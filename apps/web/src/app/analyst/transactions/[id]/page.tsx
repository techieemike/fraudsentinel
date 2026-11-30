import NotificationDetail from '../../../notification-detail';
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <NotificationDetail id={id} kind="transaction" root="/analyst"/>;}
