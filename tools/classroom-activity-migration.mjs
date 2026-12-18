// One-off, reviewed reclassification. No credentials, source text or remote
// transport here. Row numbers only have meaning in the exact backed-up snapshot.
const batch = 'classroom-activities-before-20261217';
const activity = 'activity_notes', advice = 'teacher_notes';
const kinds = [activity,'notes',advice,'helpful_notes','progress_notes','interest_notes','difficulty_notes','cause_guess'];
function check(condition) {
  if (!condition) throw new Error('Classroom review does not match the saved snapshot');
}
const joined = (items, kind) => items.filter(i => i.kind === kind).map(i => i.content).join('\n');

// A whole item is "move". For mixed or enumerated items specify each
// consecutive span by Unicode code point length and destination. No text
// replacement, guessing from punctuation, or automatic keyword rules.
function reclassify(item, decision) {
  if (decision === 'move') return [{...item, kind:activity}];
  check(Array.isArray(decision) && decision.length > 1);
  const original = Array.from(item.content);
  const keepId = Math.max(0, decision.findIndex(part => part.kind === advice));
  let start = 0;
  const parts = decision.map(({kind, length}, index) => {
    check([activity, advice].includes(kind) && Number.isSafeInteger(length) && length > 0);
    const content = original.slice(start, start + length).join('');
    start += length;
    check(content.trim());
    return {id:index === keepId ? item.id : crypto.randomUUID(), kind, content};
  });
  check(start === original.length && parts.some(p => p.kind === activity));
  return parts;
}

export function reviewedLesson(lesson, decisions) {
  const obs = lesson.observation;
  check(lesson.status === 'recorded' && !lesson.marked_error &&
    /^\d{4}-\d{2}-\d{2}$/.test(obs.business_date) && obs.business_date < '2026-12-17');
  check(obs.course_id === lesson.course.id && obs.teacher_id === lesson.teacher.id);
  const prior = obs.items ?? kinds.filter(kind => obs[kind]?.trim())
    .map(kind => ({id:crypto.randomUUID(),kind,content:obs[kind]}));
  check(kinds.every(kind => joined(prior,kind) === (obs[kind] ?? '')));
  const pending = new Map(decisions.map(d => [d.index,d.parts]));
  check(pending.size > 0 && pending.size === decisions.length);
  let index = 0;
  const items = prior.flatMap(item => {
    if (item.kind !== advice) return [item];
    const ordinal = index++;
    if (!pending.has(ordinal)) return [item];
    const decision = pending.get(ordinal);
    pending.delete(ordinal);
    return reclassify(item,decision);
  });
  check(!pending.size && items.length <= 100 && new Set(items.map(i=>i.id)).size === items.length);
  check(items.every(i=>kinds.includes(i.kind) && i.content.trim() && Array.from(i.content).length <= 16000));
  check(items.reduce((n,i)=>n+Array.from(i.content).length,0) <= 64000);
  return {...lesson, version:lesson.version+1, observation_version:lesson.observation_version+1,
    observation:{...obs, items, [activity]:joined(items,activity), [advice]:joined(items,advice)}};
}

export function lessonRows(sql) {
  return sql.exec('SELECT id,version,data FROM prd_lessons ORDER BY id').toArray();
}

// The caller verifies a digest of the decrypted backup against "before".
// Recheck every row synchronously inside the write transaction to close the
// window between the async digest and the update. Never resubmit as a relative.
export function applyReview(storage, before, plan) {
  const sql = storage.sql;
  const targets = new Set();
  check(plan.length > 0);
  const changes = plan.map(({row, decisions}) => {
    check(Number.isSafeInteger(row) && before[row] && !targets.has(row));
    targets.add(row);
    const {id,version,data} = before[row], old = JSON.parse(data);
    check(old.id === id && old.version === version);
    const next = reviewedLesson(old,decisions);
    return {id,version,data,next:JSON.stringify(next)};
  });
  return storage.transactionSync(() => {
    check(JSON.stringify(lessonRows(sql)) === JSON.stringify(before));
    for (const {id,version,data,next} of changes) {
      const oldReceipt = sql.exec(`SELECT 1 FROM prd_operations WHERE json_extract(response,'$.id')=?
        AND json_extract(response,'$.version')=? AND json_type(response,'$.observation')='object'
        AND response=? LIMIT 1`,id,version,data).toArray();
      check(oldReceipt.length === 1);
      check(sql.exec('UPDATE prd_lessons SET version=version+1,data=? WHERE id=? AND version=? AND data=?',
        next,id,version,data).rowsWritten === 1);
      // Like an observation edit, leave user history, existing references,
      // organization and reminder state intact. Keep the new snapshot addressable.
      sql.exec('INSERT INTO prd_operations(id,actor_id,request,response) VALUES(?,?,?,?)',
        crypto.randomUUID(),'system',batch+':'+id,next);
      check(sql.exec('SELECT data FROM prd_lessons WHERE id=?',id).one().data === next);
    }
    return changes.length;
  });
}
