import test from 'node:test';
import assert from 'node:assert/strict';
import { LevelProgressManager } from '../progress/LevelProgressManager.js';
import { LocalProgressStore } from '../progress/LocalProgressStore.js';
import { CloudProgressSync } from '../progress/CloudProgressSync.js';
const make = () => {
    const disk = new Map();
    const progress = new LevelProgressManager(new LocalProgressStore({getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v)}));
    for(let id=1;id<=10;id++) progress.registerLevel({id,coins:[1,2,3].map(n=>({id:`level-${id}-coin-${n}`}))});
    progress.setUser('A');
    return progress;
};
const record = (coins,time,revision=0) => ({completed:true,coinIds:coins,bestTimeMs:time,coinRevision:revision});
const data = (levels={}) => ({version:1,levels});
const setup = (progress,rpc) => {
    let account='A';
    const sync = new CloudProgressSync({progress, loadClient:async()=>({supabase:{
        auth:{getSession:async()=>({data:{session:{user:{id:account}}}})},rpc
    }})});
    sync.setUser('A');
    return {sync,account:id=>{account=id;progress.setUser(id);sync.setUser(id);}};
};
test('new device restores unlocks, unique coins and faster times; next device imports merged save',async()=>{
    let cloud=data({1:record(['level-1-coin-1'],5000),2:record(['level-2-coin-1'],6000)});
    const server=make();
    const rpc=async(_,args)=>{server.mergeProgress(cloud);server.mergeProgress(args.p_progress);cloud=server.snapshot();return {data:cloud};};
    const first=make();first.completeLevel(1,['level-1-coin-2'],{completionTimeMs:4000});
    const {sync}=setup(first,rpc);assert.equal(await sync.sync(),true);
    assert.equal(first.getLevel(3).unlocked,true);assert.equal(first.totalCoins.earned,3);assert.equal(first.getBestTime(1),4000);
    const second=make();const s=setup(second,rpc);await s.sync.sync();
    assert.equal(second.getLevel(3).unlocked,true);assert.equal(second.totalCoins.earned,3);assert.equal(second.getBestTime(1),4000);
    assert.deepEqual(new Set(second.getLevel(1).coinIds),new Set(first.getLevel(1).coinIds));
});
test('offline save retries without loss and assisted runs never upload new progress',async()=>{
    const p=make();let offline=true,sent;
    const {sync}=setup(p,async(_,args)=>{if(offline)throw Error('offline');sent=args.p_progress;return {data:sent};});
    assert.equal(await sync.sync(),false);
    p.completeLevel(1,['level-1-coin-1'],{completionTimeMs:9000});await sync.sync();
    assert.equal(p.getLevel(1).completed,true);
    p.completeLevel(2,['level-2-coin-1'],{completionTimeMs:1000,developerAssisted:true});
    offline=false;assert.equal(await sync.sync(),true);assert.equal(sent.levels[2],undefined);
    assert.equal(sent.levels[1].bestTimeMs,9000);
});
test('late response from another account cannot overwrite or be uploaded under new account',async()=>{
    const p=make();let resolve;const gate=new Promise(r=>resolve=r);let calls=0;
    const s=setup(p,async()=>{calls++;await gate;return {data:data({1:record(['level-1-coin-1'],1000)})};});
    const pending=s.sync.sync();await new Promise(r=>setImmediate(r));
    s.account('B');resolve();await pending;
    assert.equal(p.userId,'B');assert.equal(p.getLevel(1).completed,false);assert.equal(calls,1);
    // Avoid the scheduled B retry from using the deliberately fake A response.
    s.account(null);
});
test('completion during download is re-uploaded and never erased',async()=>{
    const p=make();let resolve,calls=0;const gate=new Promise(r=>resolve=r);const sent=[];
    const {sync}=setup(p,async(_,args)=>{sent.push(args.p_progress);if(++calls===1){await gate;return {data:data({2:record([],6000)})};}return {data:args.p_progress};});
    const pending=sync.sync();await new Promise(r=>setImmediate(r));
    p.completeLevel(1,['level-1-coin-1'],{completionTimeMs:3000});resolve();await pending;
    assert.equal(calls,2);assert.equal(sent[1].levels[1].bestTimeMs,3000);assert.equal(sent[1].levels[2].bestTimeMs,6000);
});
test('coin resets win over stale collections while fastest times survive',()=>{
    const p=make();p.mergeProgress(data({1:record(['level-1-coin-1'],1000)}));
    p.mergeProgress(data({1:record([],2000,1)}));
    p.mergeProgress(data({1:record(['level-1-coin-2'],900)}));
    assert.deepEqual(p.getLevel(1).coinIds,[]);assert.equal(p.getBestTime(1),900);
});
test('another tab saving during a cloud request is included in the next upload',async()=>{
    const p=make();let resolve,calls=0;const gate=new Promise(r=>resolve=r);const sent=[];
    const {sync}=setup(p,async(_,args)=>{sent.push(args.p_progress);if(++calls===1)await gate;return {data:args.p_progress};});
    const pending=sync.sync();await new Promise(r=>setImmediate(r));
    // Writes through the browser adapter without notifying this tab's manager.
    p.store.save('A',data({1:record(['level-1-coin-1'],3000)}));
    resolve();await pending;
    assert.equal(calls,2);assert.equal(sent[1].levels[1].bestTimeMs,3000);
});
test('blocked localStorage still permits private cloud saving',async()=>{
    const p=make();p.store=new LocalProgressStore(null);p.setUser('A');
    const {sync}=setup(p,async(_,args)=>({data:args.p_progress}));await sync.sync();
    p.completeLevel(1,[],{completionTimeMs:1000});await sync.sync();
    assert.equal(p.persistent,false);assert.equal(sync.state,'synced');assert.equal(p.getBestTime(1),1000);
});
