import { ConfigService } from '@nestjs/config';
import net = require('node:net');
import tls = require('node:tls');
import { kafkaConnection, kafkaSocketFactory } from './kafka-connection';
const configuration=(values:Record<string,string>={})=>({get:(key:string)=>values[key]} as ConfigService);
describe('Kafka localhost sockets and secure transport configuration',()=>{
  afterEach(()=>jest.restoreAllMocks());
  it('selects IPv4 only for advertised localhost without changing its port',()=>{const socket={setKeepAlive:jest.fn()};const connect=jest.spyOn(net,'connect').mockReturnValue(socket as any);const callback=jest.fn();kafkaSocketFactory({host:'localhost',port:9092,ssl:undefined as any,onConnect:callback});expect(connect).toHaveBeenCalledWith({host:'localhost',port:9092,family:4},callback);expect(socket.setKeepAlive).toHaveBeenCalledWith(true,60000);});
  it('preserves other broker address families',()=>{const socket={setKeepAlive:jest.fn()};const connect=jest.spyOn(net,'connect').mockReturnValue(socket as any);const callback=jest.fn();kafkaSocketFactory({host:'broker.internal',port:9093,ssl:undefined as any,onConnect:callback});expect(connect).toHaveBeenCalledWith({host:'broker.internal',port:9093},callback);});
  it('retains TLS hostname verification and server name',()=>{const socket={setKeepAlive:jest.fn()};const connect=jest.spyOn(tls,'connect').mockReturnValue(socket as any);const callback=jest.fn();kafkaSocketFactory({host:'localhost',port:9093,ssl:{rejectUnauthorized:true,ca:['test-certificate']},onConnect:callback});expect(connect).toHaveBeenCalledWith({host:'localhost',port:9093,servername:'localhost',rejectUnauthorized:true,ca:['test-certificate'],family:4},callback);});
  it('keeps existing local plaintext configuration compatible',()=>{expect(kafkaConnection(configuration())).toEqual({socketFactory:kafkaSocketFactory,ssl:false});});
  it('uses verified system certificate authorities when TLS is enabled',()=>{expect(kafkaConnection(configuration({KAFKA_TLS_ENABLED:'true'}))).toMatchObject({ssl:true});});
  it('rejects incomplete or plaintext SASL credentials',()=>{expect(()=>kafkaConnection(configuration({KAFKA_SASL_MECHANISM:'plain',KAFKA_SASL_USERNAME:'fixture',KAFKA_SASL_PASSWORD:'fixture-only'}))).toThrow('requires TLS');expect(()=>kafkaConnection(configuration({KAFKA_TLS_ENABLED:'true',KAFKA_SASL_USERNAME:'fixture'}))).toThrow('complete');});
  it('supports complete SCRAM credentials over TLS',()=>{expect(kafkaConnection(configuration({KAFKA_TLS_ENABLED:'true',KAFKA_SASL_MECHANISM:'scram-sha-256',KAFKA_SASL_USERNAME:'fixture',KAFKA_SASL_PASSWORD:'fixture-only'}))).toMatchObject({ssl:true,sasl:{mechanism:'scram-sha-256',username:'fixture',password:'fixture-only'}});});
  it('rejects partial mutual TLS without exposing certificate material',()=>{expect(()=>kafkaConnection(configuration({KAFKA_TLS_ENABLED:'true',KAFKA_TLS_CERT_FILE:'unavailable-cert'}))).toThrow('incomplete');expect(()=>kafkaConnection(configuration({KAFKA_TLS_ENABLED:'true',KAFKA_TLS_CA_FILE:'unavailable-cert'}))).toThrow('could not be loaded');});
});
