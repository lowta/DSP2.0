import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readWithRetry} from '../src/services/readWithRetry.js';
test('temporary fetch failure recovers on retry',async()=>{
 let calls=0;
 const result=await readWithRetry('test',{}, {fetcher:async()=>{if(++calls===1) throw new TypeError('Failed to fetch');return new Response('ok');}});
 assert.equal(result,'ok');assert.equal(calls,2);
});
test('transient server errors retry, authentication errors do not',async()=>{
 for(const status of [503,401]) {
 let calls=0;
 const result=await readWithRetry('test',{}, {fetcher:async()=>{calls++;return new Response('',{status:calls===1?status:200});},read:r=>r.status});
 assert.equal(calls,status===503?2:1);assert.equal(result,status===503?200:401);
 }
});
test('timeout covers response body and retries only once',async()=>{
 let calls=0;
 await assert.rejects(readWithRetry('test',{}, {timeoutMs:5,fetcher:async(url,{signal})=>{calls++;return {text:()=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError'))))};}}),{name:'TimeoutError'});
 assert.equal(calls,2);
});
test('user cancellation does not retry',async()=>{
 const controller=new AbortController();let calls=0;
 await assert.rejects(readWithRetry('test',{signal:controller.signal},{fetcher:async()=>{calls++;controller.abort();throw new TypeError('cancelled');}}),{name:'AbortError'});
 assert.equal(calls,1);
});
test('invalid response is not retried as a connection failure',async()=>{
 let calls=0;
 await assert.rejects(readWithRetry('test',{}, {fetcher:async()=>{calls++;return new Response('invalid json');},read:r=>r.json()}),SyntaxError);
 assert.equal(calls,1);
});
