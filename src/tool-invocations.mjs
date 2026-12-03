import {parse} from 'acorn';

const property=(object,key)=>object?.properties?.find(p=>(p.key.name || p.key.value)===key)?.value;
const name=node=>node?.type==='Identifier'?node.name:node?.type==='MemberExpression'?(node.property.name || node.property.value):'';

// Resolve public wrapper source as syntax. Nothing from a tool record is executed.
export class ToolInvocations {
  constructor() { this.stored=new Map(); }
  inspect(source) {
    this.actions=[];
    const commands=[], locals=new Map(), wrappers=new Set();
    let textContext=source;
    const value=node=>{
      if(!node)return;
      if(node.type==='Literal')return node.value;
      if(node.type==='Identifier')return locals.get(node.name);
      if(node.type==='ArrayExpression')return node.elements.map(value);
      if(['ArrowFunctionExpression','FunctionExpression'].includes(node.type))return textContext.slice(node.start,node.end);
      if(node.type==='TemplateLiteral') {
        const parts=node.expressions.map(value);
        if(parts.some(v=>v===undefined))return;
        return node.quasis.map((q,i)=>q.value.cooked+(i<parts.length?parts[i]:'')).join('');
      }
      if(node.type==='BinaryExpression' && node.operator==='+') {
        const left=value(node.left),right=value(node.right);
        if(left!==undefined && right!==undefined)return left+right;
      }
      if(node.type==='CallExpression' && name(node.callee)==='load')return this.stored.get(value(node.arguments[0]));
      if(node.type==='CallExpression' && name(node.callee)==='eval')return value(node.arguments[0]);
    };
    const isWrapper=(text,seen=new Set())=>{
      if(typeof text!=='string' || seen.size>8 || seen.has(text))return false;
      seen.add(text);
      return /\bexec_command\b/.test(text) || [...wrappers].some(n=>text.includes(n+'(')) ||
        [...text.matchAll(/\bload\(\s*['"]([^'"]+)['"]\s*\)/g)].some(match=>isWrapper(this.stored.get(match[1]),seen));
    };
    let depth=0,visited=0;
    const scan=(text,args)=>{
      if(typeof text!=='string' || text.length>512000 || depth>5)return;
      let tree;
      try{tree=parse(text,{ecmaVersion:'latest',sourceType:'module',allowAwaitOutsideFunction:true});}catch{return;}
      const fn=tree.body[0]?.expression;
      const callable=['ArrowFunctionExpression','FunctionExpression'].includes(fn?.type);
      if(callable && args===undefined)return;
      const previousText=textContext,previousLocals=callable?new Map(locals):null;
      textContext=text;
      if(callable)fn.params.forEach((param,index)=>{
        const key=param.name || param.left?.name || param.argument?.name;
        if(key)locals.set(key,param.type==='RestElement'?args.slice(index):args[index]);
      });
      depth++;
      const walk=node=>{
        if(!node || typeof node!=='object' || ++visited>50000)return;
        if(node.type==='VariableDeclarator' && node.id.type==='Identifier') {
          const result=value(node.init);
          if(result!==undefined)locals.set(node.id.name,result);
          if(isWrapper(result) || isWrapper(text.slice(node.init?.start || 0,node.init?.end || 0)))wrappers.add(node.id.name);
        }
        if(node.type==='CallExpression') {
          const called=name(node.callee);
          if(called==='map') {
            const values=value(node.callee.object),callback=node.arguments[0],parameter=callback?.params?.[0];
            if(Array.isArray(values) && parameter && values.length<100) {
              const names=parameter.type==='ArrayPattern'?parameter.elements.map(p=>p.name):[parameter.name];
              const previous=names.map(n=>locals.get(n));
              for(const entry of values) {
                names.forEach((n,i)=>locals.set(n,parameter.type==='ArrayPattern'?entry?.[i]:entry));
                walk(callback.body);
              }
              names.forEach((n,i)=>previous[i]===undefined?locals.delete(n):locals.set(n,previous[i]));
            }
          }
          if(called==='store' && typeof value(node.arguments[0])==='string' && value(node.arguments[1])!==undefined)this.stored.set(value(node.arguments[0]),value(node.arguments[1]));
          if(called==='eval')scan(value(node.arguments[0]));
          if(called==='exec_command') {
            const command=value(property(node.arguments[0],'cmd'));
            if(typeof command==='string'){commands.push(command);this.actions.push({kind:'shell',command});}
          } else if(called==='write_stdin') {
            const session=value(property(node.arguments[0],'session_id'));
            if(session!==undefined)this.actions.push({kind:'poll',session:String(session)});
          } else if(wrappers.has(called) || isWrapper(value(node.callee))) {
            const implementation=value(node.callee);
            if(typeof implementation==='string')scan(implementation,node.arguments.map(value));
          }
        }
        for(const [key,child]of Object.entries(node)) {
          if(['start','end'].includes(key))continue;
          if(Array.isArray(child))for(const entry of child)walk(entry);
          else if(child && typeof child==='object')walk(child);
        }
      };
      walk(tree);depth--;textContext=previousText;
      if(previousLocals){locals.clear();for(const [key,val]of previousLocals)locals.set(key,val);}
    };
    scan(source);
    return [...new Set(commands)];
  }
}
