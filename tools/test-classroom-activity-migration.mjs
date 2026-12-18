import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {reviewedLesson} from './classroom-activity-migration.mjs';

const make = (date='2026-12-16') => ({
  id:randomUUID(),version:3,observation_version:2,creator_name:'合成家人',creator_id:randomUUID(),
  status:'recorded',marked_error:false,course:{id:'c',name:'合成课'},teacher:{id:'t',name:'合成老师'},
  observation:{business_date:date,course_id:'c',teacher_id:'t',teacher_notes:'投球\n搭积木。回家练习\n不确定',items:[
    {id:randomUUID(),kind:'teacher_notes',content:'投球'},
    {id:randomUUID(),kind:'teacher_notes',content:'搭积木。回家练习'},
    {id:randomUUID(),kind:'teacher_notes',content:'不确定'}]},
  request_generation:3,organization:{seen_observation_version:2,state:'done'}
});
const move={index:0,parts:'move'};
const split={index:1,parts:[{kind:'activity_notes',length:4},{kind:'teacher_notes',length:4}]};

test('reviewed ranges conserve content, identity, unrelated items and prior references',()=>{
  const old=make(),copy=structuredClone(old),next=reviewedLesson(old,[move,split]);
  assert.deepEqual(old,copy);
  assert.equal(next.observation.activity_notes,'投球\n搭积木。');
  assert.equal(next.observation.teacher_notes,'回家练习\n不确定');
  assert.equal(next.observation.items[0].id,old.observation.items[0].id);
  assert.equal(next.observation.items[2].id,old.observation.items[1].id);
  assert.deepEqual(next.observation.items[3],old.observation.items[2]);
  assert.deepEqual(next,{...old,observation:next.observation,version:4,observation_version:3});
  delete old.observation.items;
  assert.equal(reviewedLesson(old,[move]).observation.items.length,1);
});
test('date boundary, deleted, flagged, stale, duplicate or incomplete plans stop',()=>{
  for(const lesson of [make('2026-12-17'),make('2026-12-18'),{...make(),status:'deleted'},
    {...make(),status:'withdrawn'},{...make(),marked_error:true}])assert.throws(()=>reviewedLesson(lesson,[move]));
  const old=make();
  for(const plan of [[],[move,move],[{index:4,parts:'move'}],[{...split,index:0}]])
    assert.throws(()=>reviewedLesson(old,plan));
  old.observation.teacher_notes='changed';
  assert.throws(()=>reviewedLesson(old,[move]));
});

test('SQLite Durable Object rolls back a late failure and rejects the original plan after success',async()=>{
  const helper = await readFile(new URL('classroom-activity-migration.mjs',import.meta.url),'utf8');
  const mf = new Miniflare({compatibilityDate:'2026-07-30',modules:true,
    durableObjects:{DB:{className:'Fixture',useSQLite:true}},
    script:helper.replaceAll('export function','function')+`
      export default {fetch(req,env){return env.DB.get(env.DB.idFromName('fixture')).fetch(req)}};
      export class Fixture {
        constructor(ctx){this.storage=ctx.storage;}
        async fetch(req) {
          const {lessons,plan}=await req.json(), sql=this.storage.sql;
          sql.exec('CREATE TABLE prd_lessons(id TEXT PRIMARY KEY,version INTEGER,data TEXT)');
          sql.exec('CREATE TABLE prd_operations(id TEXT PRIMARY KEY,actor_id TEXT,request TEXT,response TEXT)');
          function receipt(l){sql.exec('INSERT INTO prd_operations VALUES(?,?,?,?)',crypto.randomUUID(),l.creator_id,'synthetic',JSON.stringify(l));}
          for(const l of lessons)sql.exec('INSERT INTO prd_lessons VALUES(?,?,?)',l.id,l.version,JSON.stringify(l));
          const before=lessonRows(sql),first=JSON.parse(before[0].data),last=JSON.parse(before[1].data);
          receipt(first);
          const fails=()=>{try{applyReview(this.storage,before,plan);return false;}catch{return true;}};
          const rolledBack=fails() && JSON.stringify(lessonRows(sql))===JSON.stringify(before)
            && sql.exec('SELECT COUNT(*) AS n FROM prd_operations').one().n===1;
          receipt(last);
          const count=applyReview(this.storage,before,plan);
          return Response.json({rolledBack,count,blocked:fails(),versions:lessonRows(sql).map(l=>l.version),
            receipts:sql.exec('SELECT COUNT(*) AS n FROM prd_operations').one().n});
        }
      }`});
  try {
    const plan=[0,1].map(row=>({row,decisions:[move,split]}));
    const response=await mf.dispatchFetch('https://synthetic.invalid/',{method:'POST',body:JSON.stringify({lessons:[make(),make()],plan})});
    assert.deepEqual(await response.json(),{rolledBack:true,count:2,blocked:true,versions:[4,4],receipts:4});
  } finally {await mf.dispose();}
});
