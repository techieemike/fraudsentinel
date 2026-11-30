import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { NotificationQuery } from './notifications.controller';
interface Actor {id:string;orgId:string|null;role:Role}
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma:PrismaService){}
  private scope(actor:Actor){if(!actor.orgId||![Role.ADMIN,Role.ANALYST].includes(actor.role as 'ADMIN'|'ANALYST'))throw new ForbiddenException('Notifications require an authorised tenant administrator or analyst.');return {orgId:actor.orgId,recipientId:actor.id};}
  async list(query:NotificationQuery,actor:Actor){
    const scope=this.scope(actor),where={...scope,...(query.priority?{priority:query.priority}:{}),...(query.type?{type:query.type}:{}),...(query.unread==='true'?{readAt:null}:query.unread==='false'?{readAt:{not:null}}:{})};
    const [data,total,unread]=await this.prisma.$transaction([this.prisma.inAppNotification.findMany({where,take:query.pageSize,skip:(query.page-1)*query.pageSize,orderBy:[{createdAt:'desc'},{id:'desc'}],select:{id:true,type:true,priority:true,transactionId:true,escalationId:true,message:true,readAt:true,createdAt:true}}),this.prisma.inAppNotification.count({where}),this.prisma.inAppNotification.count({where:{...scope,readAt:null}})]);
    return {data,unread,pagination:{page:query.page,pageSize:query.pageSize,total}};
  }
  async read(id:string|undefined,actor:Actor){
    const scope=this.scope(actor);
    return this.prisma.$transaction(async tx=>{
      if(id&&!await tx.inAppNotification.findFirst({where:{...scope,id},select:{id:true}}))throw new NotFoundException('Notification not found.');
      const result=await tx.inAppNotification.updateMany({where:{...scope,...(id?{id}:{}),readAt:null},data:{readAt:new Date()}});
      if(result.count)await tx.auditLog.create({data:{orgId:scope.orgId,userId:actor.id,action:'IN_APP_NOTIFICATIONS_READ',entity:'InAppNotification',entityId:id,metadata:{count:result.count}}});
      return {updated:result.count};
    });
  }
}
