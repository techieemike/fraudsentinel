import { Prisma, Role } from '@prisma/client';
type Database=Pick<Prisma.TransactionClient,'user'|'permission'|'simulationRun'>;
export async function processingActor(db:Database,row:{orgId:string;actorId:string|null;simulationRunId:string|null},claimedActorId?:string){
  if(row.simulationRunId){
    const run=await db.simulationRun.findFirst({where:{id:row.simulationRunId,orgId:row.orgId,org:{isActive:true}},select:{requestedById:true}});
    if(!run||claimedActorId&&run.requestedById!==claimedActorId)return null;
    const actor=await db.user.findFirst({where:{id:run.requestedById,isActive:true,activationStatus:'ACTIVE',OR:[{role:Role.SUPER_ADMIN,orgId:null},{role:Role.ADMIN,orgId:row.orgId}]},select:{id:true}});
    return actor;
  }
  if(!row.actorId||claimedActorId&&row.actorId!==claimedActorId)return null;
  const actor=await db.user.findFirst({where:{id:row.actorId,orgId:row.orgId,role:Role.ADMIN,isActive:true,activationStatus:'ACTIVE',org:{isActive:true}},select:{id:true}});
  if(!actor||!await db.permission.findFirst({where:{role:Role.ADMIN,action:'transactions.ingest',OR:[{orgId:null},{orgId:row.orgId}]},select:{id:true}}))return null;
  return actor;
}
