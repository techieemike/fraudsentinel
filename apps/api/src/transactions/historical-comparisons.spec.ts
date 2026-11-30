import { buildHistoricalComparisons } from './historical-comparisons';

describe('Historical comparison snapshots',()=>{
  it('uses actual amounts and preserves empty and missing relations separately',()=>{
    const evidence=buildHistoricalComparisons(320,'NGN',{accountId:['50','100','150'],merchant:[]});
    expect(evidence.source).toBe('SCORING_SNAPSHOT');
    expect(evidence.relations.accountId).toEqual({count:3,averageAmount:100,currentToAverageRatio:3.2});
    expect(evidence.relations.merchant).toEqual({count:0,averageAmount:0,currentToAverageRatio:null});
    expect(evidence.relations.deviceId).toBeUndefined();
  });
  it('retains a limited sample without inventing a baseline',()=>{
    expect(buildHistoricalComparisons(100,'NGN',{deviceId:['25']}).relations.deviceId.count).toBe(1);
  });
  it.each([['NaN'],['0'],['-5'],['1','2','3','4','5','6']])('rejects invalid historical sample %j',(...values)=>{
    expect(()=>buildHistoricalComparisons(100,'NGN',{merchant:values})).toThrow();
  });
});
