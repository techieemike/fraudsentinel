import { ConfigService } from '@nestjs/config';
import { ISocketFactory, KafkaConfig } from 'kafkajs';
import { connect as tcpConnect, isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { readFileSync } from 'node:fs';

// Docker Desktop's advertised localhost endpoint can accept IPv6 then reset its
// Kafka protocol connection. Scope IPv4 selection to localhost Kafka sockets;
// preserve broker addresses/ports, other DNS resolution, TLS/SNI and keepalive.
export const kafkaSocketFactory:ISocketFactory=({host,port,ssl,onConnect})=>{
  const family=host.toLowerCase()==='localhost'?{family:4}:{};
  const socket=ssl?tlsConnect({host,port,...(!isIP(host)?{servername:host}:{}),...ssl,...family},onConnect):tcpConnect({host,port,...family},onConnect);
  socket.setKeepAlive(true,60000);return socket;
};

export function kafkaConnection(config:ConfigService):Pick<KafkaConfig,'socketFactory'|'ssl'|'sasl'>{
  const enabled=config.get('KAFKA_TLS_ENABLED')==='true';
  const ca=config.get<string>('KAFKA_TLS_CA_FILE'),cert=config.get<string>('KAFKA_TLS_CERT_FILE'),key=config.get<string>('KAFKA_TLS_KEY_FILE');
  if((ca||cert||key)&&!enabled||!!cert!==!!key)throw new Error('Kafka TLS configuration is incomplete.');
  let ssl:KafkaConfig['ssl']=enabled;
  if(enabled&&(ca||cert)){
    try{ssl={rejectUnauthorized:true,...(ca?{ca:[readFileSync(ca,'utf8')]}:{}),...(cert?{cert:readFileSync(cert,'utf8'),key:readFileSync(key!,'utf8')}:{})};}
    catch{throw new Error('Kafka TLS certificate configuration could not be loaded.');}
  }
  const mechanism=config.get<string>('KAFKA_SASL_MECHANISM'),username=config.get<string>('KAFKA_SASL_USERNAME'),password=config.get<string>('KAFKA_SASL_PASSWORD');
  let sasl:KafkaConfig['sasl'];
  if(mechanism||username||password){
    if(!enabled||!username||!password||!['plain','scram-sha-256','scram-sha-512'].includes(mechanism??''))throw new Error('Kafka SASL requires TLS and complete supported credentials.');
    sasl=mechanism==='plain'?{mechanism:'plain',username,password}:mechanism==='scram-sha-256'?{mechanism:'scram-sha-256',username,password}:{mechanism:'scram-sha-512',username,password};
  }
  return {socketFactory:kafkaSocketFactory,ssl,...(sasl?{sasl}:{})};
}
