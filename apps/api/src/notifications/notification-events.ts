import { Prisma } from '@prisma/client';
export const IN_APP_EVENT='fraud.in-app.v1';
export function queueNotification(tx:Prisma.TransactionClient,orgId:string,transactionId:string,payload:Prisma.InputJsonObject){
  return tx.alertOutbox.create({data:{orgId,eventType:IN_APP_EVENT,aggregateId:transactionId,payload}});
}
