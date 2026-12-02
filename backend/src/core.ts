
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
export function slug(s:string) { if(!/^[a-z][a-z0-9-]{0,30}$/.test(s)) throw Error('Invalid slug'); return s; }
export function seal(value:string,key:Buffer) {
 if(key.length!==32) throw Error('Key must be 32 bytes');
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
 return {iv:iv.toString('hex'),data:Buffer.concat([c.update(value,'utf8'),c.final()]).toString('hex'),tag:c.getAuthTag().toString('hex')};
}
export function open(v:ReturnType<typeof seal>,key:Buffer) {
 const c=createDecipheriv('aes-256-gcm',key,Buffer.from(v.iv,'hex'));c.setAuthTag(Buffer.from(v.tag,'hex'));
 return Buffer.concat([c.update(Buffer.from(v.data,'hex')),c.final()]).toString();
}
export function limits(memory:number,cpus:number,pids:number) {
 return {Memory:memory,MemorySwap:memory,NanoCpus:cpus,PidsLimit:pids,CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],ReadonlyRootfs:true,Tmpfs:{'/tmp':'rw,noexec,nosuid,size=64m,mode=1777'}};
}
