import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
test('team progress stays read-only across loads and live updates',async()=>{
 class Node {
  constructor(tag){this.tagName=tag;this.children=[];this.hidden=false;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
 }
 const root=new Node('main'),calls=[],mounts=[];
 const document={createElement:tag=>new Node(tag),querySelector:()=>root};
 const source=fs.readFileSync(new URL('../public/supervisors.js',import.meta.url),'utf8')
  .replace(/^import .*;\r?\n/,'').replace('export function installSupervisors','function installSupervisors');
 const ctx=vm.createContext({document,threadStatusLabel:()=> 'Running'});
 vm.runInContext(source+'\nglobalThis.install=installSupervisors;',ctx);
 const team={parentThreadId:'main',workers:[{threadId:'worker',title:'Review installation',state:'running',activeTurnId:'turn'}]};
 const ui=ctx.install({getThread:()=> 'main',api:async(...args)=>{calls.push(args);return {data:[team]};},childChats:{mount:(section,options)=>mounts.push(options)}});
 await ui.open();
 assert.equal(root.children[0].open,false);
 root.children[0].open=true;
 ui.receive(team);
 assert.equal(root.children[0].open,true);
 root.children[0].open=false;
 ui.receive({...team,workers:[{...team.workers[0],state:'idle',activeTurnId:null}]});
 const tags=node=>[node.tagName,...node.children.flatMap(tags)];
 assert.equal(root.children[0].children[0].textContent,'Team progress');
 assert.ok(!tags(root).some(tag=>['button','textarea','input','select'].includes(tag)));
 assert.equal(root.children[0].open,false);
 assert.equal(mounts.length,3);
 root.children[0].open=true;
 await ui.open();
 assert.equal(root.children[0].open,false);
 assert.ok(mounts.every(options=>options.readOnly===true));
 assert.ok(calls.every(args=>args.length===1&&args[0].startsWith('/api/supervisors?')));
 ui.receive({...team,closed:true});
 assert.equal(root.children[0].hidden,true);
});
