import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LiveTransactionsService, provenance, syntheticLabels } from './live-transactions.service';
describe('Live monitoring and safe explanations',()=>{
  const db={transaction:{findFirst:jest.fn(),findMany:jest.fn()},transactionIngestion:{count:jest.fn(),aggregate:jest.fn(),groupBy:jest.fn()},alertOutbox:{groupBy:jest.fn()}};
  const service=new LiveTransactionsService(db as unknown as PrismaService),actor={id:'actor',orgId:'tenant-a',role:Role.ADMIN};
  beforeEach(()=>{jest.resetAllMocks();db.transaction.findFirst.mockResolvedValue({id:'transaction',transactionRef:'ref',orgId:'tenant-a',merchantId:'merchant-a',amount:15000.50,currency:'NGN',riskScore:75,riskLevel:'HIGH',modelVersion:'v3',aiExplanation:null,features:{ensembleWeights:{lightgbm:.6,xgboost:0,graphsage:.4},privateCustomerIdentifier:'MUST NOT LEAK'},rawPayload:{synthetic:true,accountId:'MUST NOT LEAK'}});});
  it('distinguishes explicit provenance from unmarked legacy records',()=>{expect(provenance({synthetic:true})).toBe('SYNTHETIC');expect(provenance({synthetic:false})).toBe('NON_SYNTHETIC');expect(provenance(null)).toBe('UNMARKED');expect(provenance({legacy:true})).toBe('UNMARKED');});
  it('shows recorded synthetic ground truth separately and never invents legacy labels',()=>{expect(syntheticLabels({synthetic:true,syntheticScenario:'HIGH',syntheticGroundTruthFraud:false})).toEqual({syntheticScenario:'HIGH',syntheticGroundTruthFraud:false});expect(syntheticLabels({synthetic:true})).toEqual({syntheticScenario:null,syntheticGroundTruthFraud:null});expect(syntheticLabels({synthetic:false,syntheticScenario:'CRITICAL',syntheticGroundTruthFraud:true})).toEqual({syntheticScenario:null,syntheticGroundTruthFraud:null});});
  it.each([Role.ADMIN,Role.ANALYST,Role.VIEWER])('scopes %s explanations to the authenticated tenant',async role=>{const result=await service.explanation('transaction',{...actor,role});expect(db.transaction.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id:'transaction',orgId:actor.orgId}}));expect(JSON.stringify(result)).not.toContain('MUST NOT LEAK');expect(result.provenance).toBe('SYNTHETIC');});
  it('restricts merchant-owner evidence to assigned merchants',async()=>{await service.explanation('transaction',{...actor,role:Role.MERCHANT_OWNER});expect(db.transaction.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({merchant:{ownerships:{some:{orgId:actor.orgId,userId:actor.id}}}})}));});
  it.each([null,'tenant-a'])('denies platform administrator transaction explanation access with orgId %s',async orgId=>{
    await expect(service.explanation('transaction',{...actor,orgId,role:Role.SUPER_ADMIN})).rejects.toMatchObject({status:403});
    expect(db.transaction.findFirst).not.toHaveBeenCalled();
    expect(db.transaction.findMany).not.toHaveBeenCalled();
  });
  it('returns404 for a foreign or missing transaction',async()=>{db.transaction.findFirst.mockResolvedValue(null);await expect(service.explanation('foreign',actor)).rejects.toMatchObject({status:404});});
  it.each([Role.ANALYST,Role.VIEWER,Role.MERCHANT_OWNER])('denies %s access to administrative live operations',async role=>{await expect(service.snapshot({page:1,pageSize:25},{...actor,role})).rejects.toMatchObject({status:403});});
  it('denies cross-tenant administrator monitoring',async()=>{await expect(service.snapshot({page:1,pageSize:25,orgId:'tenant-b'},actor)).rejects.toMatchObject({status:403});});
  it('reconstructs legacy context using earlier event AND availability times, tenant/currency/provenance and bounded entity samples',async()=>{
    const createdAt=new Date('2026-11-22T17:02:58Z'),timestamp=new Date('2026-11-22T17:02:57Z');
    const row={id:'tx',transactionRef:'TX-TEST',modelVersion:'test-model',aiExplanation:null,orgId:'tenant-a',merchantId:'merchant-a',amount:320,currency:'NGN',createdAt,transactionTimestamp:timestamp,riskScore:87.63,riskLevel:'HIGH',features:{graphNeighbors:{accountId:3}},rawPayload:{synthetic:true,accountId:'private-account'}};
    db.transaction.findFirst.mockResolvedValue(row);db.transaction.findMany.mockResolvedValue([{amount:50},{amount:100},{amount:150}]);
    const result=await service.explanation('tx',actor);
    expect(result.accessLevel).toBe('FULL');
    if(result.accessLevel!=='FULL') {
      throw new Error('Expected full XAI access.');
    }
    expect(result.evidence.historicalComparisons).toMatchObject({source:'RECONSTRUCTED',relations:{accountId:{count:3,averageAmount:100,currentToAverageRatio:3.2}}});
    for(const [query] of db.transaction.findMany.mock.calls) {
      expect(query.where.AND).toEqual(expect.arrayContaining([expect.objectContaining({orgId:'tenant-a',currency:'NGN',id:{not:'tx'},transactionTimestamp:{lt:timestamp},createdAt:{lt:createdAt}}),{rawPayload:{path:['synthetic'],equals:true}}]));
      expect(query.take).toBe(5);expect(query.orderBy).toEqual([{transactionTimestamp:'desc'},{id:'desc'}]);
    }
    expect(result.riskScore).toBe(87.63);expect(result.riskLevel).toBe('HIGH');
    expect(JSON.stringify(result)).not.toContain('private-account');expect(row.features).not.toHaveProperty('historicalComparisons');
  });
  it('serializes the persisted snapshot unchanged and never reconstructs it',async()=>{
    const snapshot={currentAmount:320,currency:'NGN',historyLimitPerRelation:5,relations:{accountId:{count:3,averageAmount:100,currentToAverageRatio:3.2}}};
    db.transaction.findFirst.mockResolvedValue({id:'tx',transactionRef:'TX-TEST',orgId:'tenant-a',merchantId:'merchant-a',amount:320,currency:'NGN',riskScore:87.63,riskLevel:'HIGH',modelVersion:'test-model',aiExplanation:null,features:{historicalComparisons:snapshot},rawPayload:{synthetic:true}});
    const result=await service.explanation('tx',actor);
    expect(result.accessLevel).toBe('FULL');
    if(result.accessLevel!=='FULL') {
      throw new Error('Expected full XAI access.');
    }
    expect(result.evidence.historicalComparisons).toEqual(snapshot);expect(db.transaction.findMany).not.toHaveBeenCalled();
  });
  it('does not invent history for unmarked legacy provenance or missing tenant identity',async()=>{
    db.transaction.findFirst.mockResolvedValue({id:'tx',transactionRef:'TX-TEST',orgId:'tenant-a',merchantId:'merchant-a',amount:320,currency:'NGN',riskScore:87.63,riskLevel:'HIGH',modelVersion:'test-model',aiExplanation:null,createdAt:new Date(),transactionTimestamp:new Date(),features:{},rawPayload:null});
    const result=await service.explanation('tx',actor);
    expect(result.accessLevel).toBe('FULL');
    if(result.accessLevel!=='FULL') {
      throw new Error('Expected full XAI access.');
    }
    expect(result.evidence.historicalComparisons).toBeUndefined();expect(db.transaction.findMany).not.toHaveBeenCalled();
  });

  it.each([Role.ADMIN,Role.ANALYST])(
    'returns full explanation access for %s',
    async role=>{
      const result=await service.explanation(
        'transaction',{...actor,role}
      );

      expect(result.accessLevel).toBe('FULL');
      expect(result.allowedLevels).toEqual([
        'simple','analyst','technical'
      ]);

      expect(result).toHaveProperty('evidence');
      expect(result).toHaveProperty('modelVersion','v3');
      expect(result.simpleExplanation.riskScore).toBe(75);
      expect(result.simpleExplanation.riskLevel).toBe('HIGH');
    }
  );

  it.each([Role.MERCHANT_OWNER,Role.VIEWER])(
    'returns only sanitized explanation access for %s',
    async role=>{
      const result=await service.explanation(
        'transaction',{...actor,role}
      );

      expect(result.accessLevel).toBe('RESTRICTED');
      expect(result.allowedLevels).toEqual(['simple']);

      expect(result).not.toHaveProperty('evidence');
      expect(result).not.toHaveProperty('modelVersion');
      expect(result).not.toHaveProperty('summary');
      expect(result).not.toHaveProperty('rawPayload');

      expect(result.riskScore).toBe(75);
      expect(result.riskLevel).toBe('HIGH');

      expect(result.simpleExplanation.riskScore).toBe(75);
      expect(result.simpleExplanation.transactionAmount)
        .toBe('NGN 15,000.50');

      expect(JSON.stringify(result)).not.toMatch(
        /MUST NOT LEAK|ensembleWeights|supportingModels|inputFeatures|explanationEvidence|lightgbm|graphsage|xgboost/i
      );
    }
  );

  it('never reconstructs confidential history for a merchant owner',async()=>{
    db.transaction.findFirst.mockResolvedValue({
      id:'transaction',
      transactionRef:'ref',
      orgId:'tenant-a',
      merchantId:'merchant-a',
      amount:15000.50,
      currency:'NGN',
      createdAt:new Date('2026-11-22T17:02:58Z'),
      transactionTimestamp:new Date('2026-11-22T17:02:57Z'),
      riskScore:75,
      riskLevel:'HIGH',
      modelVersion:'v3',
      aiExplanation:null,
      features:{},
      rawPayload:{synthetic:true,accountId:'private-account'}
    });

    const result=await service.explanation(
      'transaction',{...actor,role:Role.MERCHANT_OWNER}
    );

    expect(result.accessLevel).toBe('RESTRICTED');
    expect(db.transaction.findMany).not.toHaveBeenCalled();
    expect(result.simpleExplanation.graphFactors).toEqual([]);
    expect(result.simpleExplanation.historicalStatements)
      .toEqual([
        'Detailed historical comparisons are restricted for this account.'
      ]);
  });

  it.each([Role.ADMIN,Role.ANALYST,Role.MERCHANT_OWNER,Role.VIEWER])(
    'denies explanation access for %s without tenant identity',
    async role=>{
      await expect(service.explanation(
        'transaction',{...actor,orgId:null,role}
      )).rejects.toMatchObject({status:403});

      expect(db.transaction.findFirst).not.toHaveBeenCalled();
    }
  );

});
