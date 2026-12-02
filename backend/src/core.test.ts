
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {slug,seal,open,limits} from './core.js';
test('reject unsafe resource names',()=>{for(const s of ['../x','a;drop','', 'UPPER'])assert.throws(()=>slug(s));assert.equal(slug('demo-1'),'demo-1');});
test('authenticated secret encryption',()=>{const k=Buffer.alloc(32,1),v=seal('password',k);assert.equal(open(v,k),'password');assert.throws(()=>open(v,Buffer.alloc(32,2)));v.tag='00'.repeat(16);assert.throws(()=>open(v,k));});
test('runtime restrictions',()=>{const l=limits(512,100,32);assert.equal(l.ReadonlyRootfs,true);assert.equal(l.MemorySwap,l.Memory);assert.deepEqual(l.CapDrop,['ALL']);});
