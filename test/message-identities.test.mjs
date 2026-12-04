import test from 'node:test';import assert from 'node:assert/strict';
import {ProjectedMessageIds} from '../src/projected-message-ids.mjs';import {mergeHistory} from '../src/merge-history.mjs';
const event=(type,fields)=>({type:'event_msg',payload:{type,...fields}});
const response=(id,text,phase='commentary')=>({type:'response_item',payload:{type:'message',role:'assistant',id,phase,content:[{type:'output_text',text}]}});
test('legacy IDs resolve only from the saved ordinal, turn, phase and exact native message identity',()=>{
  const ids=new ProjectedMessageIds();ids.consume(event('task_started',{turn_id:'turn'}));
  ids.consume(event('user_message',{message:'<environment_context>internal</environment_context>'}));
  ids.consume(event('user_message',{message:'',images:['photo']}));
  ids.consume(response('native-one','Same words'));ids.consume(event('agent_message',{message:'Same words',phase:'commentary'}));
  ids.consume(event('agent_message',{message:'Same words',phase:'commentary'}));ids.consume(response('native-two','Same words'));
  const item=n=>({id:'item-'+n,type:'agentMessage',text:'Same words',phase:'commentary'});
  assert.equal(ids.resolve(item(2),'turn'),'native-one');assert.equal(ids.resolve(item(3),'turn'),'native-two');
  assert.equal(ids.resolve(item(2),'other'),'item-2');assert.equal(ids.resolve({...item(2),text:'Changed'},'turn'),'item-2');assert.equal(ids.resolve({...item(2),phase:'final_answer'},'turn'),'item-2');
  assert.equal(ids.resolve(item(4),'turn'),'item-4');
});
test('identity indexing excludes private messages and remains bounded',()=>{
  const ids=new ProjectedMessageIds({limit:1});ids.consume(event('task_started',{turn_id:'turn'}));
  ids.consume(response('private','private','analysis'));ids.consume(event('agent_message',{message:'private',phase:'analysis'}));
  for(const [id,text]of [['first','one'],['second','two']]){ids.consume(response(id,text));ids.consume(event('agent_message',{message:text,phase:'commentary'}));}
  assert.equal(ids.ordinal,2);assert.equal(ids.records.size,1);assert.equal(ids.resolve({id:'item-1',type:'agentMessage',text:'one',phase:'commentary'},'turn'),'item-1');
});

test('a repeated saved response from an earlier turn cannot become the identity of a new reply',()=>{
  const ids=new ProjectedMessageIds();ids.consume(event('task_started',{turn_id:'old'}));ids.consume(response('native-old','Same'));ids.consume(event('agent_message',{message:'Same',phase:'commentary'}));
  ids.consume(event('task_started',{turn_id:'new'}));ids.consume(response('native-old','Same'));ids.consume(event('agent_message',{message:'Same',phase:'commentary'}));ids.consume(response('native-new','Same'));
  assert.equal(ids.resolve({id:'item-2',type:'agentMessage',text:'Same',phase:'commentary'},'new'),'native-new');
});
test('history and live tools merge by exact identity, without collapsing repeated text or moving tools past replies',()=>{
  const entry=(id,type='agentMessage',extra={})=>({turnId:'turn',item:{id,type,text:'Repeated',...extra}});
  const saved=[entry('final'),entry('commentary'),entry('user','userMessage')];
  const live=[entry('final'),entry('command','commandExecution'),entry('commentary'),entry('user','userMessage')];
  assert.deepEqual(mergeHistory(saved,live).map(e=>e.item.id),['final','command','commentary','user']);
  const repeated=mergeHistory([entry('two'),entry('one')],[entry('two'),entry('one')]);assert.equal(repeated.length,2);
  const alias=mergeHistory([entry('native','agentMessage',{bridgeLegacyId:'item-1'})],[entry('native')]);assert.equal(alias[0].item.bridgeLegacyId,'item-1');
});
