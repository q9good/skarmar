import {ReadObservation} from './lesson-observation-view';
import {observationItems,withObservationItems,type ObservationKind,type ObservationItem} from './observation-items';
import {ActualGoalPicker} from './actual-goal-picker';
import {actualGoalRelations} from './actual-goal-relations';
import {palettes,neutral} from './ui-palette';
import {UiButton} from './ui-components';
import {dataKey} from './data-epoch';
import {Disclosure} from './disclosure';
import {SectionButton,SectionTabs,ContentGroup} from './section-tabs';
import {authSessionGuard} from './api';
import {resetAfterFailure} from './pending-request';
import {DraftRecovery} from './draft-recovery';
import {createDraftStore} from './draft-store-native';
import type {DraftStore} from './draft-store';
import {useStableOptions,OptionsUpdate} from './stable-options';
import {RelationPicker} from './relation-picker';
import {GuidedField} from './guided-field';
import {LessonPractice} from './lesson-practice-view';
import {SaveStatus,trackLocalSave} from './save-status';
import {ExampleHint} from './input-guidance';
import {useLessonOutbox} from './prd-outbox-view';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, request } from './api';
import { DateField, Select } from './controls';
import { localDate, uuid } from './draft';
import { useAuth } from './auth';
import { DetailOverlay } from './overlay';
import { Pressable, Text, TextInput } from './readability';
import type { Catalog, Saved, Snapshot } from './foundation';
import { canRefreshObservation, observationForEdit, decodeLessonDrafts, emptyObservation, organizationOf, observationText, lessonSearchSources, needsReview, currentlyClaimed, monthRange, shiftMonth, lessonTotals, rankedCatalogChoices, type Lesson, type LessonDraft, type LessonWrite, type Observation, type OrganizationInput, type NewKnowledge, type WithdrawalCapability } from './prd-lessons';
const queues = new Map<string, Promise<void>>();
const labelsForFeedback=(v:string)=>({helpful:'有帮助',uncertain:'不确定',unhelpful:'没帮上'} as Record<string,string>)[v]??v;
const note = (e: unknown) => e instanceof Error ? e.message : '操作未完成，请保留填写后重试';
function Action({title,press,disabled,secondary=true}:{title:string;press:()=>void;disabled?:boolean;secondary?:boolean}){return <UiButton title={title} tone="classroom" variant={secondary?'secondary':'primary'} disabled={disabled} press={press}/>;}
function Field({ label, question, value, change, placeholder, disabled, multiline = true,exampleInitiallyOpen=false }: { label: string; question?: string; value: string; change: (v:string)=>void; placeholder?: string; disabled?: boolean; multiline?: boolean;exampleInitiallyOpen?:boolean }) {return <GuidedField label={label} value={value} change={change} question={question} placeholder={placeholder} disabled={disabled} multiline={multiline} exampleInitiallyOpen={exampleInitiallyOpen}/>;}
function Check({ title, checked, press, disabled }: { title: string; checked: boolean; press: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={title} aria-checked={checked} accessibilityState={{ checked, disabled }} onPress={press} disabled={disabled} style={{ padding: 10, backgroundColor: palettes.classroom.soft, borderRadius: 8 }}><Text>{checked ? '☑' : '☐'} {title}</Text></Pressable>;
}
function CatalogChoice({ kind, value, relatedId, change, data, accepted, lesson, disabled }: { kind: 'course'|'teacher'; value: string; relatedId: string; change: (v:string)=>void; data: Snapshot; accepted: (s:Saved)=>void; lesson?: Lesson; disabled: boolean }) {
  const outbox=useLessonOutbox();
  const [panel, setPanel] = useState(false), [search, setSearch] = useState(''), [name, setName] = useState(''), [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const pending = useRef<Parameters<typeof request>[2]>(undefined);
  const label = kind === 'course' ? '课程' : '老师';
  const options = data.catalog.filter(c => c.input.kind === kind && (c.input.active || c.id === value));
  const [pickerOptions,setPickerOptions]=useState<Catalog[]>([]);
  const optionLabel = (c:Catalog) => lesson?.[kind].id === c.id ? `${lesson[kind].name}${lesson[kind].name !== c.input.name ? '（历史名称）' : ''}` : c.input.name;
  return <View style={{ gap: 8 }}>
    <Action title={`${kind==='course'?'课程名称（必填）':'授课老师（必填）'}：${options.find(c=>c.id===value)?optionLabel(options.find(c=>c.id===value)!):`请选择${label}`}`} disabled={disabled} press={()=>{setPickerOptions(rankedCatalogChoices(data.lessons,data.catalog,kind,localDate(),relatedId));setSearch('');setPanel(true);}} />
    {panel && <DetailOverlay tone="classroom" title={`选择${label}`} close={() => { if (!saving) setPanel(false); }}>
      {relatedId&&<Text>{kind==='teacher'?'按这门课程的历史授课次数排序':'按这位老师的历史上课次数排序'}</Text>}
      <Field label={`搜索${label}`} value={search} change={setSearch} multiline={false} />
      {pickerOptions.filter(c => c.input.name.includes(search)).map(c => <Action key={c.id} title={c.input.name} disabled={saving||!data.catalog.some(row=>row.id===c.id&&row.input.active)} press={() => { change(c.id); setPanel(false); }} />)}
      <Field label={`新增${label}名称`} value={name} change={setName} disabled={saving || Boolean(pending.current)} multiline={false} placeholder={kind === 'course' ? '例如：语言课' : '例如：张老师'} />
      {error && <Text accessibilityRole="alert">{error}</Text>}
      <Action title={saving ? '正在保存…' : '保存并选用'} disabled={saving || !name.trim()} secondary={false} press={() => void (async () => {
        setSaving(true); setError('');
        const body = pending.current ?? { id: uuid(), operation_id: uuid(), expected_version: null, change_note: '', mutation: { kind: 'catalog', value: { kind, name: name.trim(), active: true } } };
        pending.current = body;
        try { const payload = body as import('./foundation').Write; await outbox.queue.enqueue({kind:'catalog',value:payload}); change(payload.id); pending.current = undefined; setName(''); setPanel(false); await outbox.sync(); }
        catch(e) { if(e instanceof ApiError && [400,401,403,409,413,422].includes(e.status)) pending.current = undefined; setError(note(e)); }
        finally { setSaving(false); }
      })()} />
    </DetailOverlay>}
  </View>;
}
const themes = [
  ['activity_notes','课堂活动','这节课实际做了什么？每条记一个活动，老师布置的练习请写在下一栏。','例如：和同伴轮流把球投进篮子。'],
  ['teacher_notes','老师交代的练习或建议','想支持什么目标？遇到什么困难？老师怎样分析原因，建议怎样做？请把猜测与事实分开。','例如：目标是听完指令再开始；收玩具时常漏掉第二步。老师猜测是还没注意到提示，建议先叫名字、等他表示准备好，再给一个短指令；熟练后逐步增加步骤。'],
  ['difficulty_notes','我看到需要支持或提高的','当时想做什么？哪一步遇到了困难？怎样帮助后有什么变化？','例如：换材料时离开，大人陪他休息后再试'],
  ['helpful_notes','我看到的好方法','老师或孩子用了什么做法？在什么情况下有帮助？','例如：先让孩子选材料，再示范一步，他愿意接着试'],
  ['progress_notes','做得更好了／在别处也会了','和以前比有什么变化？换材料或换人时也会吗？','例如：换一本书，也会主动指给人看'],
  ['interest_notes','感兴趣、主动尝试、和人互动的','什么吸引了他？他怎样主动表达或邀请别人？','例如：拿着新玩具来找我一起玩'],
] as const;
function ObservationFields({value,change,disabled}:{value:Observation;change:(v:Partial<Observation>)=>void;disabled:boolean}){
 // When a draft is replaced, new categories follow the incoming items.
 const [expanded,setExpanded]=useState<Partial<Record<ObservationKind,boolean>>>({});
 const update=(items:ObservationItem[])=>{const normalized=items.map(i=>i.id.startsWith('legacy-')?{...i,id:uuid()}:i);change(withObservationItems(value,normalized));};
 const rows=observationItems(value),allThemes=[...themes,['notes','今天课上怎么样？','一条记一件事：看到什么、成人怎样回应、后来怎样。','例如：今天一起玩了轮流游戏'],['cause_guess','原因猜测（待核实）','每条猜测单独记录，不把猜测当成事实。','例如：也许是在等候时需要休息']] as const;
 return <><Text>想补充哪些线索？每类可逐条添加，一条只记一件事；也可以全部跳过。</Text>{allThemes.map(([key,title,question,example])=>{
  const items=rows.filter(i=>i.kind===key),visible=expanded[key]??(items.length>0);
  const count=items.filter(i=>i.content.trim()).length;
  return <View key={key} style={{gap:8}}><Check title={title} checked={visible} disabled={disabled} press={()=>{
   if(!visible&&!items.length)update([...rows,{id:uuid(),kind:key,content:''}]);
   setExpanded(v=>({...v,[key]:!visible}));
  }}/>{!visible&&count>0&&<Text>{title}已填 {count} 条，点上方展开查看。</Text>}{visible&&<>
   {items.map((item,index)=><View key={item.id} style={{gap:6,padding:10,borderWidth:1,borderColor:neutral.border,borderRadius:10}}><Field label={`${title} ${index+1}`} question={question} value={item.content} placeholder={example} exampleInitiallyOpen={!item.content.trim()} change={content=>update(rows.map(i=>i.id===item.id?{...i,content}:i))} disabled={disabled}/><Action title={`移除${title} ${index+1}`} disabled={disabled} press={()=>update(rows.filter(i=>i.id!==item.id))}/></View>)}
   <Action title={`添加一条${title}`} disabled={disabled} press={()=>update([...rows,{id:uuid(),kind:key as ObservationKind,content:''}])}/>
  </>}</View>;
 })}<Text>补充或更新后自动提醒家人回看；每条都独立保留，不自动生成目标或经验。</Text><Check title="请爸爸妈妈看看" checked={value.request_review} disabled={disabled} press={()=>change({request_review:!value.request_review})}/>{value.request_review&&<Field label="给家人的留言（可选）" value={value.review_message} change={review_message=>change({review_message})} disabled={disabled}/>}
 <Check title="这门课程刚开始上（家人明确标记，可选）" checked={value.course_started===true} disabled={disabled} press={()=>change({course_started:!value.course_started})}/>
 </>;
}

function Bindings({ data, goalIds, methodIds, change, disabled }: { data:Snapshot; goalIds:string[]; methodIds:string[]; change:(g:string[],m:string[])=>void; disabled:boolean }) {return <><Text>关联目标</Text><RelationPicker label="关联目标" options={data.goals.map(g=>({id:g.id,label:g.input.title}))} selected={goalIds} disabled={disabled} toggle={id=>change(goalIds.includes(id)?goalIds.filter(v=>v!==id):[...goalIds,id],methodIds)}/><Text>关联方法</Text><RelationPicker label="关联方法" options={data.methods.map(m=>({id:m.id,label:m.input.title}))} selected={methodIds} disabled={disabled} toggle={id=>change(goalIds,methodIds.includes(id)?methodIds.filter(v=>v!==id):[...methodIds,id])}/></>;}

function OrganizationFields({ value, change, data, lesson, actorId, source, disabled,openKnowledge,createGoal,createMethod }: { createGoal?:()=>void;createMethod?:(ids:string[])=>void;value:OrganizationInput; change:(v:Partial<OrganizationInput>)=>void; data:Snapshot; lesson:Lesson; actorId:string; source?:Observation; disabled:boolean;openKnowledge?:(id:string)=>void }) {
  const [knowledgeEditor,setKnowledgeEditor]=useState<number|null>(null), [actionEditor,setActionEditor]=useState<number|null>(null);
  const toggle = (ids:string[],id:string)=>ids.includes(id)?ids.filter(v=>v!==id):[...ids,id];
  const selected=value.targets.map(t=>t.goal_id);
  const modifyKnowledge=(index:number,patch:Partial<NewKnowledge>)=>change({ new_knowledge:value.new_knowledge.map((k,i)=>i===index?{...k,...patch}:k) });
  return <>
    <ContentGroup title="把课堂线索用于下一次家庭干预" tone="classroom"><Text>先核对观察，再按需记为目标、方法、经验或下一步。老师的建议不直接计为实际训练。</Text></ContentGroup><Text style={{fontSize:18,fontWeight:'600'}}>整理时依据的课堂观察</Text><ReadObservation value={source ?? lesson.observation} />
    {(value.seen_observation_version!==lesson.observation_version||value.request_generation!==lesson.request_generation) && <><Text>原观察后来有补充。已有经验保留原内容，可核对后使用最新观察。</Text><Action title="改用最新观察继续整理" disabled={disabled} press={()=>change({seen_observation_version:lesson.observation_version,request_generation:lesson.request_generation})} /></>}

    <Disclosure title="本课实际覆盖（可选）" defaultOpen={Boolean(value.targets.length||value.focus_goal_ids.length||value.method_ids.length)} summary={`${value.targets.length+value.focus_goal_ids.length}个直接目标 · ${value.method_ids.length}个方法`}>
      <Text>只选本节课确实练过或观察过的目标和方法。老师建议回家练习的，不计入这节课覆盖；不确定时可以不选，之后再补。</Text>
      <ActualGoalPicker data={data} selected={[...selected,...value.focus_goal_ids]} disabled={disabled} toggle={id=>{
        const g=data.goals.find(g=>g.id===id);if(!g)return;
        if(g.input.level==='long')change({focus_goal_ids:toggle(value.focus_goal_ids,id)});
        else change({targets:selected.includes(id)?value.targets.filter(t=>t.goal_id!==id):[...value.targets,{goal_id:id,note:''}]});
      }}/>
      {value.targets.map(t=><Field key={t.goal_id} label={`${data.goals.find(g=>g.id===t.goal_id)?.input.title}的一句观察（可选）`} value={t.note} change={note=>change({targets:value.targets.map(v=>v.goal_id===t.goal_id?{...v,note}:v)})} disabled={disabled}/>)}
      <Text>本课实际使用的方法（可不选）</Text><RelationPicker label="课堂实际方法" prefix="实际方法：" options={data.methods.map(m=>({id:m.id,label:m.input.title,related:m.input.goal_ids.some(id=>actualGoalRelations(data.goals,[...selected,...value.focus_goal_ids]).associated.has(id))}))} selected={value.method_ids} disabled={disabled} toggle={id=>change({method_ids:toggle(value.method_ids,id)})}/>
      <Text>保存整理后更新机构覆盖和合计；不会增加家庭干预次数。同一节课对同一目标只计一次，上级由本课的目标快照自动关联。</Text>
    </Disclosure>
    <LessonPractice lesson={lesson} data={data} value={value} change={change} disabled={disabled} openKnowledge={openKnowledge}/>
    <View testID="lesson-output-entrypoints" style={{gap:8}}>
    <Text style={{fontSize:18,fontWeight:'600'}}>需要留下什么？</Text>
    <View style={{gap:8}}><Text>没有合适条目时，可以在这里新建。</Text>{createGoal&&<Action title="根据观察新建目标" disabled={disabled} press={createGoal}/>} {createMethod&&<Action title="根据观察新建方法" disabled={disabled} press={()=>createMethod([...selected,...value.focus_goal_ids])}/>}<Text>保存后返回核对；回家建议不计本课覆盖。</Text></View>
    {(['difficulty','experience'] as const).map(kind=><Action key={kind} title={kind==='difficulty'?'记一条困难':'记一条经验'} disabled={disabled} press={()=>change({ new_knowledge:[...value.new_knowledge,{id:uuid(),kind,content:'',goal_ids:[...selected,...value.focus_goal_ids],method_ids:[...value.method_ids],stage:null,next_review_date:null}] })} />)}
    </View>
    {value.new_knowledge.map((k,i)=><View key={k.id} style={{gap:8,padding:12,backgroundColor:'#FFFFFF',borderRadius:10}}>
      <Field label={k.kind==='difficulty'?`困难内容 ${i+1}`:`经验内容 ${i+1}`} value={k.content} change={content=>modifyKnowledge(i,{content})} disabled={disabled} placeholder={k.kind==='difficulty'?'写下实际与预期的差别，以及成人的回应':'写下有帮助的做法或待试的想法'} />
      {k.kind==='experience' ? <Select label={`经验阶段 ${i+1}`} value={k.stage ?? ''} disabled={disabled} onChange={stage=>modifyKnowledge(i,{stage:stage?stage as NewKnowledge['stage']:null})} options={[{value:'',label:'请选择当前阶段'},{value:'idea',label:'想法'},{value:'try',label:'可尝试'},{value:'helpful',label:'已有多次观察到帮助'}]} /> : <DateField label={`下次回看日期 ${i+1}（可选）`} value={k.next_review_date??''} disabled={disabled} onChange={date=>modifyKnowledge(i,{next_review_date:date||null})} />}
      <Text>关联：{k.goal_ids.map(id=>data.goals.find(g=>g.id===id)?.input.title).concat(k.method_ids.map(id=>data.methods.find(m=>m.id===id)?.input.title)).filter(Boolean).join('、')||'尚未选择'}</Text>
      <Action title={`调整关联 ${i+1}`} disabled={disabled} press={()=>setKnowledgeEditor(i)} />
      <Action title={`取消新增条目 ${i+1}`} disabled={disabled} press={()=>change({new_knowledge:value.new_knowledge.filter((_,j)=>j!==i)})} />
    </View>)}

    {value.new_actions.map((a,i)=><View key={a.id} style={{gap:8}}><DateField label={`下一步建议日期 ${i+1}（可选）`} value={a.suggested_date??''} disabled={disabled} onChange={v=>change({new_actions:value.new_actions.map((a,j)=>i===j?{...a,suggested_date:v||null}:a)})}/><Field label={`下一步 ${i+1}`} value={a.content} disabled={disabled} placeholder="例如：请老师示范后在家尝试" change={content=>change({new_actions:value.new_actions.map((v,j)=>j===i?{...v,content}:v)})} />
      <Check title={`下一步 ${i+1} 由我负责`} checked={a.assignee_id===actorId} disabled={disabled} press={()=>change({new_actions:value.new_actions.map((v,j)=>j===i?{...v,assignee_id:v.assignee_id===actorId?null:actorId}:v)})} />
      <Text>关联：{a.goal_ids.map(id=>data.goals.find(g=>g.id===id)?.input.title).concat(a.method_ids.map(id=>data.methods.find(m=>m.id===id)?.input.title)).filter(Boolean).join('、')||'尚未选择'}</Text><Action title={`调整下一步关联 ${i+1}`} disabled={disabled} press={()=>setActionEditor(i)}/><Text>取消“由我负责”后由家人待认领。</Text><Action title={`取消下一步 ${i+1}`} disabled={disabled} press={()=>change({new_actions:value.new_actions.filter((_,j)=>j!==i)})} /></View>)}
    <Action title="写下下一步" disabled={disabled} press={()=>change({new_actions:[...value.new_actions,{id:uuid(),content:'',goal_ids:[...selected,...value.focus_goal_ids],method_ids:[...value.method_ids],assignee_id:actorId}]})} />
    <Select label="这条记录如何处理" value={value.processing} disabled={disabled} onChange={processing=>change({processing:processing as OrganizationInput['processing'],request_generation:lesson.request_generation})} options={[{value:'keep',label:'只保存整理，不改变待办'},{value:'claim',label:'我来整理'},{value:'take_over',label:'从其他家人接手'},{value:'complete',label:'已处理'},{value:'reopen',label:'重新留待处理'}]} />
    <Field label="处理说明（可选）" value={value.outcome} change={outcome=>change({outcome})} disabled={disabled} placeholder="例如：已记下困难，下次复盘再看看" />
    {actionEditor!==null&&value.new_actions[actionEditor]&&<DetailOverlay tone="classroom" title="调整下一步的关联" close={()=>setActionEditor(null)}><Bindings data={data} goalIds={value.new_actions[actionEditor].goal_ids} methodIds={value.new_actions[actionEditor].method_ids} disabled={disabled} change={(goal_ids,method_ids)=>change({new_actions:value.new_actions.map((a,i)=>i===actionEditor?{...a,goal_ids,method_ids}:a)})}/></DetailOverlay>}
    {knowledgeEditor!==null&&value.new_knowledge[knowledgeEditor]&&<DetailOverlay tone="classroom" title="调整经验或困难的关联" close={()=>setKnowledgeEditor(null)}><Bindings data={data} goalIds={value.new_knowledge[knowledgeEditor].goal_ids} methodIds={value.new_knowledge[knowledgeEditor].method_ids} disabled={disabled} change={(goal_ids,method_ids)=>modifyKnowledge(knowledgeEditor,{goal_ids,method_ids})} /></DetailOverlay>}
  </>;
}

export function LessonHub({ data:remoteData, actorId, actorName, admin, mode, refresh, savedLesson, catalogSaved, openGoal, openMethod, scrollTop, interventionEntry, openAction,requested,onRequested,openKnowledge,inboxManaged=false,createGoal,createMethod }: { createGoal?:()=>void;createMethod?:(ids:string[])=>void;data:Snapshot; actorId:string; actorName:string; admin:boolean; mode:'today'|'records'|'detail'; refresh:()=>Promise<void>; savedLesson:(l:Lesson)=>void; catalogSaved:(s:Saved)=>void; openGoal:(id:string)=>void; openMethod:(id:string)=>void; scrollTop:()=>void; interventionEntry?:React.ReactNode;openAction?:(id:string)=>void;requested?:{id:string;nonce:string;view?:'detail'|'organize'|'dismiss'}|null;onRequested?:()=>void;inboxManaged?:boolean;openKnowledge?:(id:string)=>void }) {
  const draftStore=useRef<DraftStore<LessonDraft>|null>(null);
 const outbox=useLessonOutbox();
  const data={...remoteData,catalog:[...remoteData.catalog,...outbox.catalog.filter(c=>!remoteData.catalog.some(r=>r.id===c.id))]};
  const scope = `${actorId}`;
  // Space is supplied by the authenticated identity, never by the form.
  const authScope = useAuth().identity.space;
  const storageKey = dataKey(`skarmar:${authScope}:${scope}:lesson-drafts:v1`);
  const [drafts,setDrafts]=useState<Record<string,LessonDraft>>({}), [editor,setEditor]=useState<string|null>(null), [ready,setReady]=useState(false), [error,setError]=useState(''), [notice,setNotice]=useState(''), [busy,setBusy]=useState(false), [receipt,setReceipt]=useState<string|null>(null), [detail,setDetail]=useState<string|null>(null);
  const [customRange,setCustomRange]=useState(false),[rangeFrom,setRangeFrom]=useState(''),[rangeTo,setRangeTo]=useState('');
  const [otherTasks,setOtherTasks]=useState(false);
  const [discard,setDiscard]=useState(false);
  const [draftChooser,setDraftChooser]=useState(false);
  const [totalsBy,setTotalsBy]=useState<'teacher'|'course'>('teacher');
  const [section,setSection]=useState<'classroom'|'totals'>('classroom'), [month,setMonth]=useState(()=>localDate().slice(0,7)), [countMonth,setCountMonth]=useState(()=>localDate().slice(0,7)), [selectedGroup,setSelectedGroup]=useState<string|null>(null), [search,setSearch]=useState(''), [teachersOnly,setTeachersOnly]=useState(false);
  useEffect(()=>{if(mode==='records'){const current=localDate().slice(0,7);setMonth(current);setCountMonth(current);setCustomRange(false);setSelectedGroup(null);setSection('classroom');}},[mode,localDate().slice(0,7)]);
  const [withdrawal,setWithdrawal]=useState<WithdrawalCapability|null>(null),[withdrawalLoading,setWithdrawalLoading]=useState(false),[withdrawalError,setWithdrawalError]=useState('');
  const refs=useRef(drafts), alive=useRef(true), inFlight=useRef(false),discardEpoch=useRef(0);
  useEffect(()=>{
    alive.current=true;
    void (async()=>{ await queues.get(storageKey)?.catch(()=>undefined);const parsed=decodeLessonDrafts(await AsyncStorage.getItem(storageKey));
      if(alive.current){draftStore.current=createDraftStore(storageKey,decodeLessonDrafts,parsed);refs.current=parsed;setDrafts(parsed);setReady(true);}
    })().catch(e=>setError(note(e)));
    return()=>{alive.current=false;};
  },[storageKey]);
  const persist=(next:Record<string,LessonDraft>)=>{
    refs.current=next;setDrafts(next);
    const task=draftStore.current!.save(next);queues.set(storageKey,task);trackLocalSave(storageKey,task);
    void task.catch(e=>{if(alive.current)setError(note(e));});return task;
  };
 const draftRecovery=()=> <DraftRecovery store={draftStore.current} scope={storageKey} label="课记" adopted={rows=>{refs.current=rows;setDrafts(rows);setError('');}} restored={(entry,value)=>{const rows={...refs.current,[entry]:value};refs.current=rows;setDrafts(rows);setEditor(entry);setError('');}}/>;
  const open=(lesson?:Lesson,phase:LessonDraft['phase']='basic')=>{
    if(!ready||!outbox.ready)return;
    const id=lesson?.id??uuid(), key=`${id}:${phase==='dismissal'?'dismissal':phase==='organization'?'organization':'observation'}`;
    const existing=refs.current[key];
    if(!existing||(phase==='observation'&&lesson&&canRefreshObservation(existing,lesson))){
      const draft:LessonDraft={phase,source:lesson?.observation,request:{id,operation_id:uuid(),expected_version:lesson?(phase==='organization'||phase==='dismissal'?lesson.organization_version:lesson.observation_version):null,action:(phase==='organization'||phase==='dismissal')&&lesson?{kind:'organization',value:{...organizationOf(lesson),...(phase==='dismissal'?{processing:'complete' as const,outcome:'关闭本次待办：重复或无需继续整理'}:{})}}:{kind:'observation',value:lesson?observationForEdit(lesson.observation):emptyObservation(localDate())}}};
      void persist({...refs.current,[key]:draft});
    }
    setEditor(key);setDiscard(false);setError('');setNotice('');setDetail(null);
  };
  useEffect(()=>{if(!requested||!ready)return;const lesson=data.lessons.find(l=>l.id===requested.id);if(!lesson)return;onRequested?.();if(lesson.status==='recorded'){if(requested.view==='detail')setDetail(lesson.id);else open(lesson,requested.view==='dismiss'?'dismissal':'organization');}else setError('这条课记已撤销或删除，待办将刷新。');},[requested?.nonce,ready,data.lessons]);
  const draft=editor?drafts[editor]:undefined;
  const candidate=useStableOptions(data,editor,draft?.request.action.kind==='organization'?[...draft.request.action.value.targets.map(t=>t.goal_id),...draft.request.action.value.method_ids]:[]),options=candidate.options;
  const remote=draft?data.lessons.find(l=>l.id===draft.request.id):undefined;
  const expected=remote?(draft?.request.action.kind==='observation'?remote.observation_version:draft?.request.action.kind==='organization'?remote.organization_version:remote.version):null;
  const conflict=Boolean(draft&&remote&&draft.request.expected_version!==expected);
  const renderEpoch=discardEpoch.current;
  const patch=(patch:Partial<Observation>|Partial<OrganizationInput>)=>{
    const current=editor?refs.current[editor]:undefined;
    if(inFlight.current||renderEpoch!==discardEpoch.current||!current||current.pending||busy||!editor)return;
    const action=current.request.action;
    if(action.kind!=='observation'&&action.kind!=='organization')return;
    const next={...current,request:{...current.request,operation_id:uuid(),action:{...action,value:{...action.value,...patch}} as LessonWrite['action']}};
    if(action.kind==='organization'&&'seen_observation_version' in patch&&remote&&remote.observation_version===patch.seen_observation_version)next.source=remote.observation;
    void persist({...refs.current,[editor]:next});
  };
  const perform=(lesson:Lesson,kind:'withdraw'|'delete'|'acknowledge'|'mark_error',marked=true)=>{
    if(!ready)return;
    const key=`${lesson.id}:administration`;
    const next:LessonDraft=refs.current[key]??{phase:'administration',source:lesson.observation,request:{id:lesson.id,operation_id:uuid(),expected_version:lesson.version,action:kind==='mark_error'?{kind,value:{marked}}:{kind}}};
    void persist({...refs.current,[key]:next});setEditor(key);setDetail(null);setError('');
  };
  const submit=async()=>{
    if(!draft||!editor||inFlight.current||(conflict&&!draft.pending))return;
    const key=editor,raw=draft.pending??draft.request;
    const payload:LessonWrite=draft.pending?raw:raw.action.kind==='observation'&&raw.action.value.items?{...raw,action:{kind:'observation',value:withObservationItems(raw.action.value,raw.action.value.items.filter(i=>i.content.trim()))}}:raw;
    setBusy(true);inFlight.current=true;setError('');const assertSession=authSessionGuard();let sent=false;
    try{
      if(payload.expected_version===null&&payload.action.kind==='observation'){
        await outbox.queue.enqueue({kind:'lesson',value:payload},Boolean(draft.pending));
        const remaining={...refs.current};delete remaining[key];
        try{await persist(remaining);}catch{ /* Queue is durable and still hides this original draft. */ }
        setEditor(null);setError('');scrollTop();setNotice(Platform.OS==='web'&&!navigator.onLine?'课记已保存在本机待上传，服务器确认后才计节数。':'正在上传课记，服务器确认后才计节数…');
        await outbox.sync();const entry=outbox.queue.value.entries[payload.id];
        if(entry?.status==='confirmed'){
          setReceipt(payload.id);setNotice('已记下，家人刷新即可看到。');await refresh().catch(()=>undefined);
        }else setNotice(entry?.status==='blocked'?'课记上传已暂停，请核对上方原因；本机填写仍保留。':'课记已保存在本机待上传，服务器确认后才计节数。');
        return;
      }
      await persist({...refs.current,[key]:{...draft,request:payload,pending:payload}});assertSession();sent=true;
      const lesson=await request<Lesson>(`/prd/lessons/${payload.id}`,'PUT',payload);savedLesson(lesson);
      const next={...refs.current};delete next[key];
      let cleanupFailed=false;try{await persist(next);}catch{cleanupFailed=true;}
      setEditor(null);setReceipt(lesson.status==='recorded'?lesson.id:null);setError('');
      setNotice(cleanupFailed?'记录已保存，本机草稿暂未清除；再次提交同一次操作不会重复记录。':lesson.status==='withdrawn'?'课记已撤销，不再计节数。':lesson.status==='deleted'?'课记已删除。':'已记下，家人刷新即可看到。');
      scrollTop();try{await refresh();}catch{setNotice(v=>v+' 列表暂未刷新。');}
    }catch(e){
      if(resetAfterFailure(Boolean(draft.pending),sent,e)){void persist({...refs.current,[key]:{...draft,pending:undefined,request:{...draft.request,operation_id:uuid()}}});if(e instanceof ApiError&&e.status===409)await refresh().catch(()=>undefined);}
      setError(sent||e instanceof ApiError?note(e):draft.pending?'本机存储未完成；上次提交结果仍待确认，请保留填写后重试。':'本机草稿未保存，尚未发送，请保留页面后重试。');
    }finally{setBusy(false);inFlight.current=false;}
  };
  const selected=detail?data.lessons.find(l=>l.id===detail):undefined;
  useEffect(()=>{
    let current=true;setWithdrawal(null);setWithdrawalError('');
    if(!selected){setWithdrawalLoading(false);return()=>{current=false;};}
    setWithdrawalLoading(true);
    void request<WithdrawalCapability>(`/prd/lessons/${selected.id}/withdrawal-capability`).then(value=>{if(!current)return;if(value.lesson_version!==selected.version){setWithdrawalError('课记已有新版本，请刷新后核对可撤销条件。');return;}setWithdrawal(value);}).catch(e=>{if(current)setWithdrawalError(note(e));}).finally(()=>{if(current)setWithdrawalLoading(false);});
    return()=>{current=false;};
  },[selected?.id,selected?.version]);
  const confirmed=receipt?data.lessons.find(l=>l.id===receipt):undefined;
  const today=localDate(), active=data.lessons.filter(l=>l.status==='recorded');
  const monthBounds=monthRange(section==='totals'?countMonth:month);
  const {start,end}=section==='totals'&&customRange?{start:rangeFrom,end:rangeTo}:monthBounds;
  const validRange=[start,end].every(v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v)&&start<=end;
  const searchSources=(lesson:Lesson)=>lessonSearchSources(lesson,data.knowledge,search);
  const records=active.filter(l=>l.observation.business_date>=start&&l.observation.business_date<=end&&(!teachersOnly||Boolean(l.observation.teacher_notes))&&(!search||searchSources(l).length>0)).sort((a,b)=>b.observation.business_date.localeCompare(a.observation.business_date)||b.created_at.localeCompare(a.created_at));
  const totals=validRange?lessonTotals(data.lessons,start,end,today,totalsBy):[];
  const draftName=(d:LessonDraft)=>{const a=d.request.action;if(a.kind!=='observation'){const l=data.lessons.find(l=>l.id===d.request.id);return `${l?.observation.business_date??''} · ${l?.course.name??'课记'} · ${l?.teacher.name??'老师待核对'} · ${d.phase==='dismissal'?'关闭待办':d.phase==='organization'?'整理':'核对'}`;}const courseId=a.value.course_id;return `${a.value.business_date} · ${data.catalog.find(c=>c.id===courseId)?.input.name??'未选课程'} · ${data.catalog.find(c=>c.id===a.value.teacher_id)?.input.name??'未选老师'} · 观察`; };
  const observe=draft?.request.action.kind==='observation'?draft.request.action.value:undefined;
  return <>
    <View style={{gap:14}}>
      {mode==='today'&&<SectionButton title="记录课堂" tone="classroom" primary disabled={!ready||!outbox.ready||busy} press={()=>open()}/> }
      {error&&!editor&&<Text accessibilityRole="alert">{error}</Text>}{notice&&(!confirmed||notice!=='已记下，家人刷新即可看到。')&&<Text role="status">{notice}</Text>}
      {confirmed&&mode==='today'&&<View style={{gap:10,padding:16,backgroundColor:'#FFFFFF',borderRadius:12}}><Text style={{fontSize:18,fontWeight:'600'}}>已记下：{confirmed.observation.business_date} · {confirmed.course.name} · {confirmed.teacher.name}</Text>
        <Action title="补充课堂观察" press={()=>open(confirmed,'observation')} /><Action title="完成" press={()=>{setReceipt(null);setNotice('');}} />
      </View>}
      {interventionEntry}
      {mode==='today'&&draftRecovery()}{mode==='today'&&Object.entries(drafts).some(([,d])=>!(d.request.expected_version===null&&d.request.action.kind==='observation'&&outbox.value.entries[d.request.id]))&&<Action title="继续课记" press={()=>setDraftChooser(true)}/>}
      {mode==='today'&&draftChooser&&<DetailOverlay title="选择继续的课记" close={()=>setDraftChooser(false)}>{Object.entries(drafts).filter(([,d])=>!(d.request.expected_version===null&&d.request.action.kind==='observation'&&outbox.value.entries[d.request.id])).map(([entry,d])=><Action key={entry} title={`继续：${draftName(d)}`} press={()=>{setDraftChooser(false);
        const lesson=data.lessons.find(l=>l.id===d.request.id);
        if(lesson&&d.phase==='observation'&&outbox.ready)open(lesson,'observation');
        else {setEditor(entry);setDiscard(false);setError('');}}}/>)}{!Object.keys(drafts).length&&<Text>没有未完成课记。</Text>}</DetailOverlay>}
      {mode==='today'?<>
        {!inboxManaged&&<>
        {data.lessons.filter(needsReview).length>0&&<><Text style={{fontSize:18,fontWeight:'600'}}>请家人查看</Text>{data.lessons.filter(needsReview).map(l=><View key={l.id} style={{padding:12,backgroundColor:'#FFFFFF',gap:8,borderRadius:10}}><Text>{l.request_name}请查看：{l.course.name} · {l.observation.business_date}</Text><Text>{l.request_message||'无留言，也可以直接看看观察。'}</Text><Action title={`整理：${l.course.name}`} press={()=>open(l,'organization')} /></View>)}</>}
        {data.actions.filter(a=>a.status==='pending'&&(!a.input.assignee_id||a.input.assignee_id===actorId)).map(a=><View key={a.input.id} style={{padding:12,backgroundColor:'#FFFFFF',gap:6}}><Text>待做：{a.input.content}{a.input.suggested_date?` · 建议${a.input.suggested_date}`:''}</Text><Text>负责人：{a.assignee_name??'家人待认领'}</Text>{a.source_deleted&&<Text>来源记录已删除或不可用，保留已保存的下一步。</Text>}{openAction&&<Action title={`维护下一步：${a.input.content}`} press={()=>openAction(a.input.id)}/>}</View>)}
        {data.actions.some(a=>a.status==='pending'&&a.input.assignee_id&&a.input.assignee_id!==actorId)&&<Action title={`其他家人的待做（${data.actions.filter(a=>a.status==='pending'&&a.input.assignee_id&&a.input.assignee_id!==actorId).length}）`} press={()=>setOtherTasks(v=>!v)}/>}
        {otherTasks&&data.actions.filter(a=>a.status==='pending'&&a.input.assignee_id&&a.input.assignee_id!==actorId).map(a=><View key={a.input.id} style={{gap:5}}><Text>{a.assignee_name}的下一步：{a.input.content}</Text>{openAction&&<Action title={`维护下一步：${a.input.content}`} press={()=>openAction(a.input.id)}/>}</View>)}
        </>}

      </>:mode==='records'?<>
        <SectionTabs label="机构记录视图" value={section} change={value=>{setSection(value);setSelectedGroup(null);}} items={[{value:'classroom',title:'课堂记录',tone:'classroom'},{value:'totals',title:'课时核对',tone:'classroom'}]}/>
        <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:8}}><Action title="上个月" press={()=>{setCustomRange(false);setSelectedGroup(null);section==='totals'?setCountMonth(v=>shiftMonth(v,-1)):setMonth(v=>shiftMonth(v,-1));}}/><Text>{section==='totals'?countMonth:month}</Text><Action title="下个月" press={()=>{setCustomRange(false);setSelectedGroup(null);section==='totals'?setCountMonth(v=>shiftMonth(v,1)):setMonth(v=>shiftMonth(v,1));}}/></View>
        {section==='totals'?<>
          <SectionTabs label="课时汇总口径" value={totalsBy} change={value=>{setTotalsBy(value);setSelectedGroup(null);}} items={[{value:'teacher',title:'按老师汇总',tone:'classroom'},{value:'course',title:'按课程汇总',tone:'classroom'}]}/>
          <Action title={customRange?'收起自定义日期，按整月核对':'自定义课时核对日期'} press={()=>{if(!customRange){setRangeFrom(monthBounds.start);setRangeTo(monthBounds.end);}setCustomRange(v=>!v);setSelectedGroup(null);}}/>
          {customRange&&<><DateField label="课时起始日期" value={rangeFrom} onChange={v=>{setRangeFrom(v);setSelectedGroup(null);}}/><DateField label="课时截止日期" value={rangeTo} onChange={v=>{setRangeTo(v);setSelectedGroup(null);}}/>{!validRange&&<Text>请完整填写有效起止日期，起始日期不能晚于截止日期。</Text>}</>}
          <Text>每条未撤销／删除的实际课记计一节，待核对仍计入。</Text>
          {totals.map(group=><Action key={group.id} title={`${data.catalog.find(c=>c.id===group.id)?.input.name??group.name}：${group.count} 节${group.marked?` · 待核对 ${group.marked}`:''}`} press={()=>setSelectedGroup(selectedGroup===group.id?null:group.id)} />)}
          {validRange&&!totals.length&&<Text>{customRange?'这个时间段还没有上课记录。':'这个月还没有上课记录。'}</Text>}
          {selectedGroup&&totals.find(g=>g.id===selectedGroup)&&<ContentGroup title={`${totalsBy==='teacher'?'老师':'课程'}明细：${data.catalog.find(c=>c.id===selectedGroup)?.input.name??totals.find(g=>g.id===selectedGroup)!.name}`} tone="classroom"><Text>{start} 至 {end}，共 {totals.find(g=>g.id===selectedGroup)!.count} 节；下面每张卡片是一节课。</Text><Action title="收起课时明细" press={()=>setSelectedGroup(null)}/>{totals.find(g=>g.id===selectedGroup)!.records.map(l=><LessonCard key={l.id} lesson={l} open={()=>setDetail(l.id)}/>)}</ContentGroup>}
        </>:<>
          <Field label="搜索课堂观察和老师建议" value={search} change={setSearch} multiline={false} placeholder="输入课程、老师、活动或观察中的词"/><Check title="只看老师建议" checked={teachersOnly} press={()=>setTeachersOnly(!teachersOnly)}/>
          {[...new Set(records.map(l=>l.course.id))].map(courseId=><View key={courseId} style={{gap:10}}><Text style={{fontSize:18,fontWeight:'600'}}>{data.catalog.find(c=>c.id===courseId)?.input.name??records.find(l=>l.course.id===courseId)?.course.name}</Text>{records.filter(l=>l.course.id===courseId).map(l=><LessonCard key={l.id} lesson={l} matchSource={search?searchSources(l).join('、'):teachersOnly?'老师建议':undefined} open={()=>setDetail(l.id)}/>)}</View>)}
          {!records.length&&<Text>这个月没有匹配的课记。</Text>}
        </>}
      </>:null}
    </View>
    {draft&&<DetailOverlay tone="classroom" title={draft.phase==='dismissal'?'关闭课堂待办':draft.phase==='organization'?'整理课堂记录':draft.phase==='administration'?'核对课记操作':'记录课堂'} close={()=>{if(!busy)setEditor(null);}} footer={<><SaveStatus storageKey={storageKey} sharing={busy} pending={Boolean(draft.pending)}/><Action title={busy?'正在提交…':draft.pending?'重试同一次课记提交':draft.phase==='dismissal'?'确认关闭本次待办':draft.phase==='organization'?'保存整理':draft.phase==='administration'?'确认操作':'提交记录'} secondary={false} disabled={busy||(conflict&&!draft.pending)||Boolean(observe&&(!observe.course_id||!observe.teacher_id))} press={()=>void submit()}/></>}>
      {error&&<Text accessibilityRole="alert">{error}</Text>}
      {draftRecovery()}<OptionsUpdate changed={candidate.changed} refresh={candidate.refresh}/>
      {conflict&&remote&&!draft.pending&&<View style={{padding:12,backgroundColor:'#FFFFFF',gap:10}}><Text>这一部分已有新版本，当前填写仍保留。</Text><ReadObservation value={remote.observation}/>
        <Action title="备份填写并载入最新课记" disabled={busy} press={()=>void(async()=>{try{await AsyncStorage.setItem(`${storageKey}:backup:${Date.now()}`,JSON.stringify(draft));const kind=draft.request.action.kind;const nextAction:LessonWrite['action']=kind==='observation'?{kind,value:observationForEdit(remote.observation)}:kind==='organization'?{kind,value:{...organizationOf(remote),...(draft.phase==='dismissal'?{processing:'complete' as const,outcome:draft.request.action.kind==='organization'?draft.request.action.value.outcome:'关闭本次待办'}:{})}}:draft.request.action;await persist({...refs.current,[editor!]:{...draft,backup:draft.request,source:remote.observation,request:{...draft.request,expected_version:expected,operation_id:uuid(),action:nextAction}}});setError('');}catch(e){setError(note(e));}})()}/></View>}
      {draft.backup&&<View style={{gap:8}}><Text style={{fontWeight:'600'}}>此前填写的备份，可长按复制</Text>{draft.backup.action.kind==='observation'?<ReadObservation value={draft.backup.action.value}/>:draft.backup.action.kind==='organization'?<>{draft.backup.action.value.new_knowledge.map(k=><Text selectable key={k.id}>{k.content}</Text>)}{draft.backup.action.value.new_actions.map(a=><Text selectable key={a.id}>{a.content}</Text>)}{draft.backup.action.value.feedback?.map(f=><Text selectable key={f.id}>{labelsForFeedback(f.result)}：{f.observation}</Text>)}</>:null}</View>}
      {observe&&<>
        <LessonDate value={observe.business_date} today={today} disabled={busy||Boolean(draft.pending)} change={business_date=>patch({business_date})}/>
        <CatalogChoice kind="course" value={observe.course_id} relatedId={observe.teacher_id} change={course_id=>patch({course_id})} data={data} accepted={catalogSaved} lesson={remote} disabled={busy||Boolean(draft.pending)}/>
        <CatalogChoice kind="teacher" value={observe.teacher_id} relatedId={observe.course_id} change={teacher_id=>patch({teacher_id})} data={data} accepted={catalogSaved} lesson={remote} disabled={busy||Boolean(draft.pending)}/>
        {active.filter(l=>l.id!==draft.request.id&&l.observation.business_date===observe.business_date&&l.course.id===observe.course_id&&l.teacher.id===observe.teacher_id).map(l=><Text key={l.id}>同日已有记录：{l.creator_name}，{new Date(l.created_at).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'})}；确实是另一节仍可提交。</Text>)}
        {draft.phase==='basic'&&!remote&&!observationItems(observe).length?<Action title="补充观察" disabled={busy||Boolean(draft.pending)} press={()=>void persist({...refs.current,[editor!]:{...draft,phase:'observation'}})}/>:<ObservationFields key={`${editor}:${draft.request.expected_version}`} value={observe} change={patch} disabled={busy||Boolean(draft.pending)}/>}
      </>}
      {draft.phase==='organization'&&draft.request.action.kind==='organization'&&remote&&<OrganizationFields createGoal={createGoal} createMethod={createMethod} openKnowledge={openKnowledge} value={draft.request.action.value} change={patch} data={options} lesson={remote} source={draft.source} actorId={actorId} disabled={busy||Boolean(draft.pending)}/>}
      {draft.phase==='dismissal'&&draft.request.action.kind==='organization'&&<><Text>只关闭这次查看请求，不删除课记或已有关联。重复材料可以在此说明；后来补充新观察会再次提醒。</Text>{draft.source&&<ReadObservation value={draft.source}/>}<Field label="关闭说明（可选）" value={draft.request.action.value.outcome} change={outcome=>patch({outcome})} disabled={busy||Boolean(draft.pending)}/></>}
      {draft.phase==='organization'&&remote&&needsReview(remote)&&<Action title="关闭本次课堂待办" disabled={busy} press={()=>open(remote,'dismissal')}/>}
      {draft.phase==='administration'&&<Text>{draft.request.action.kind==='withdraw'?'确认撤销这条课记？撤销后不计节数。':draft.request.action.kind==='delete'?'确认删除课记？需要管理员权限，已有派生引用时会阻止操作。':draft.request.action.kind==='acknowledge'?'告诉记录者“看到了，谢谢”，不会将待办标为已处理。':'标记记错会保留节数，待管理员核对。'}</Text>}

      {!draft.pending&&!busy&&<Action title="放弃这份本机草稿" press={()=>setDiscard(true)}/>}


    </DetailOverlay>}
    {discard&&draft&&!draft.pending&&<DetailOverlay tone="classroom" title="确认放弃课记草稿" close={()=>{if(!busy)setDiscard(false);}}>
      <Text>只清除此处未提交的填写，已保存的课记和待上传队列保持原样。放弃草稿不关闭服务端待办；材料重复时可使用“关闭本次课堂待办”。</Text>
      {error&&<Text accessibilityRole="alert">{error}</Text>}
      <Action title={busy?'正在放弃…':'确认放弃未提交填写'} disabled={busy} press={()=>void(async()=>{
        if(inFlight.current||!editor||draft.pending)return;const entry=editor;discardEpoch.current+=1;
        setBusy(true);inFlight.current=true;setError('');
        try{const next={...refs.current};delete next[entry];const task=draftStore.current!.save(next);queues.set(storageKey,task);trackLocalSave(storageKey,task);await task;refs.current=next;setDrafts(next);setEditor(null);setDiscard(false);setNotice('已放弃这份本机草稿，已保存的课记不变。');}
        catch(e){setError('草稿未能清除，填写仍保留。'+note(e));}
        finally{setBusy(false);inFlight.current=false;}
      })()}/><Action title="继续填写" disabled={busy} press={()=>{setDiscard(false);setError('');}}/>
    </DetailOverlay>}
    {selected&&<DetailOverlay tone="classroom" title="课记详情" close={()=>setDetail(null)}>
      <Text style={{fontSize:18,fontWeight:'600'}}>{selected.observation.business_date} · {selected.course.name} · {selected.teacher.name}</Text><Text>记录者：{selected.creator_name}{selected.marked_error?' · 待核对':''}</Text><ReadObservation value={selected.observation}/><LessonPractice lesson={selected} data={data} openKnowledge={openKnowledge}/>
      {selected.organization.seen_observation_version>0&&selected.organization.seen_observation_version!==selected.observation_version&&<Text>原观察有后续补充，请核对先前整理内容。</Text>}
      <Action title="补充／修改课堂观察" press={()=>open(selected,'observation')}/><Action title="整理这条记录" press={()=>open(selected,'organization')}/>
      {selected.organization.claimed_name&&<Text>整理人：{selected.organization.claimed_name} · {selected.organization.state==='done'?(needsReview(selected)?'上次已处理；新补充待回看':'已处理'):currentlyClaimed(selected)?'整理中':'新补充待回看'}</Text>}{selected.organization.outcome&&<Text>处理说明：{selected.organization.outcome}</Text>}
      {selected.organization.targets.map(t=><View key={t.goal.id} style={{gap:6}}><Text>关联目标：{t.goal.input.title} · {t.target.note}</Text><Action title={`查看关联目标：${t.goal.input.title}`} press={()=>{setDetail(null);openGoal(t.goal.id);}}/></View>)}
      {selected.organization.focus_goals.map(goal=>data.removed_goal_ids?.includes(goal.id)
       ?<Text key={goal.id}>本课长期目标：{goal.input.title}（已从目录移除）</Text>
       :<Action key={goal.id} title={`查看关联目标：${goal.input.title}`} press={()=>{setDetail(null);openGoal(goal.id);}}/>)}
      {selected.organization.methods.map(m=><Action key={m.id} title={`查看实际方法：${m.input.title}`} press={()=>{setDetail(null);openMethod(m.id);}}/>)}
      {data.knowledge.filter(k=>!k.deleted&&k.source_lesson_id===selected.id).map(k=><Text key={k.input.id}>{k.input.kind==='difficulty'?'已记困难':'已记经验'}：{k.input.content} · 保留整理时的课堂依据</Text>)}
      {data.actions.filter(a=>a.source_lesson_id===selected.id).map(a=><Text key={a.input.id}>下一步：{a.input.content}（{({pending:'待做',in_plan:'已纳入计划',completed:'已完成',cancelled:'取消'} as Record<string,string>)[a.status]??a.status}）</Text>)}
      <Text>看到了：{selected.acknowledgements.length} 位家人。轻量回应不等于已整理。</Text>
      <Action title={selected.acknowledgements.includes(actorId)?'已回应：看到了，谢谢':'看到了，谢谢'} disabled={selected.acknowledgements.includes(actorId)} press={()=>perform(selected,'acknowledge')}/>
      {withdrawalLoading?<Text>正在核对这条课记是否可撤销…</Text>:withdrawal?.allowed?<><Text>{withdrawal.reason}</Text><Action title="撤销这条课记" press={()=>perform(selected,'withdraw')}/></>:<><Text>{withdrawal?.reason||withdrawalError||'暂未能核对撤销条件；可标记记错，请管理员处理。'}</Text>{selected.marked_error?<Text accessibilityRole="alert" style={{color:neutral.danger,fontWeight:'600'}}>已标记记错，等待管理员处理；本节仍计入课时。</Text>:<Action title="标记记错，请管理员处理" press={()=>perform(selected,'mark_error')}/>}</>}
      {admin&&<><Action title="删除课记（管理员）" press={()=>perform(selected,'delete')}/>{selected.marked_error&&<Action title="取消待核对标记（管理员）" press={()=>perform(selected,'mark_error',false)}/>}</>}
    </DetailOverlay>}
  </>;
}
function LessonDate({value,today,disabled,change}:{value:string;today:string;disabled:boolean;change:(v:string)=>void}) {
  const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
  const [other,setOther]=useState(value!==today&&value!==yesterday);
  return <Disclosure title={`上课日期：${value} · 修改日期`}><View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
    {[['今天',today],['昨天',yesterday]].map(([label,date])=><Action key={label} title={label} disabled={disabled} secondary={value!==date||other} press={()=>{setOther(false);change(date);}}/>)}
    <Action title="其他日期" disabled={disabled} secondary={!other} press={()=>setOther(true)}/></View>
    {other&&<DateField label="上课日期" value={value} disabled={disabled} onChange={change}/>}</Disclosure>;
}
function LessonCard({lesson:l,open,matchSource}:{lesson:Lesson;open:()=>void;matchSource?:string}) {return <View testID={`prd-lesson-${l.id}`} style={{gap:8,padding:14,borderRadius:12,backgroundColor:'#FFFFFF'}}><Text>{l.observation.business_date} · {l.course.name} · {l.teacher.name}</Text>{matchSource&&<Text>匹配来源：{matchSource}</Text>}<Text>记录者：{l.creator_name}</Text>{l.marked_error&&<Text accessibilityRole="alert" style={{color:neutral.danger,fontWeight:'600'}}>标记记错，等待管理员处理 · 本节仍计入课时</Text>}<Text>{l.observation.activity_notes||l.observation.notes||l.observation.teacher_notes||observationItems(l.observation).find(item=>item.content.trim())?.content||'尚未补充观察'}</Text><Action title={`查看课记：${l.course.name} · ${l.observation.business_date}`} press={open}/></View>;}
