const prefix='bridge-items-v1:';
const unsupported=error=>error?.code===-32601&&/thread\/items\/list.*(?:not supported|unknown method)/i.test(error.message);

// Some native builds advertise paginated history by version but leave the item
// endpoint unimplemented. Use their full turn pages, never abbreviated summaries.
// Cursors retain native turn positions and item identities, not mutable offsets.
export class ItemHistory {
  constructor(rpc,{completeTurn}={}){this.rpc=rpc;this.completeTurn=completeTurn;this.unsupportedRoutes=new Map();}
  async list(params){
    const epoch=this.rpc.epochFor?.(params.threadId)??this.rpc.epoch;
    if(!String(params.cursor||'').startsWith(prefix)&&(!this.unsupportedRoutes.has(params.threadId)||this.unsupportedRoutes.get(params.threadId)!==epoch)){
      try{return await this.rpc.request('thread/items/list',params);}
      catch(error){if(!unsupported(error))throw error;this.unsupportedRoutes.set(params.threadId,epoch);if(this.unsupportedRoutes.size>200)this.unsupportedRoutes.delete(this.unsupportedRoutes.keys().next().value);}
    }
    return this.fromTurns(params);
  }
  cursor(threadId,filter,turnId,itemId,positions){return prefix+encodeURIComponent(JSON.stringify({threadId,filter:filter||null,turnId,itemId,positions}));}
  async fromTurns(params){
    const {threadId,turnId:filter}=params,direction=params.sortDirection||'asc',limit=params.limit??100;
    if(!['asc','desc'].includes(direction)||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid item history page');
    let anchor,nativeCursor=null,expectedTurn,initialFilter=Boolean(filter);
    if(typeof params.cursor==='string'){
      if(!params.cursor.startsWith(prefix)||params.cursor.length>65536)throw Error('History cursor needs a fresh item page');
      let state;try{state=JSON.parse(decodeURIComponent(params.cursor.slice(prefix.length)));}catch{throw Error('Invalid item history cursor');}
      if(state.threadId!==threadId||state.filter!==(filter||null)||typeof state.itemId!=='string'||typeof state.turnId!=='string'||!state.positions||!(direction in state.positions))throw Error('History cursor does not match this page');
      nativeCursor=state.positions[direction];if(nativeCursor!==null&&typeof nativeCursor!=='string')throw Error('Invalid native turn cursor');
      anchor=state.itemId;expectedTurn=state.turnId;initialFilter=false;
    }else if(params.cursor){
      if(!filter||params.cursor.type!=='item'||typeof params.cursor.itemId!=='string')throw Error('Item anchors require a turn');
      anchor=params.cursor.itemId;
    }
    const data=[],seen=new Set();let firstCursor=null,lastCursor=null,hasMore=false;
    // A turn filter may need locating once; continuation uses its native cursor.
    let scanDirection=initialFilter?'desc':direction;
    for(let pages=0;pages<10000;pages++){
      const signature=JSON.stringify([scanDirection,nativeCursor]);if(seen.has(signature))throw Error('Native history cursor did not advance');seen.add(signature);
      const start=nativeCursor;
      const page=await this.rpc.request('thread/turns/list',{threadId,limit:1,sortDirection:scanDirection,itemsView:'full',...(start?{cursor:start}:{})});
      let turn=page.data?.[0];if(!turn)break;
      if(initialFilter&&turn.id!==filter){if(!page.nextCursor)break;if(pages===9999)throw Error('Requested turn exceeds the history scan limit');nativeCursor=page.nextCursor;continue;}
      if(expectedTurn&&turn.id!==expectedTurn)throw Error('History anchor turn is no longer available');
      if(turn.itemsView!=='full'||!Array.isArray(turn.items))throw Error('Native backend did not return full history');
      if(this.completeTurn)turn=await this.completeTurn(threadId,turn);
      const positions={[scanDirection]:start};
      if(page.backwardsCursor)positions[scanDirection==='asc'?'desc':'asc']=page.backwardsCursor;
      let items=direction==='desc'?[...turn.items].reverse():turn.items;
      if(anchor){const index=items.findIndex(item=>item.id===anchor);if(index<0)throw Error('History anchor item is no longer available');items=items.slice(index+1);anchor=null;expectedTurn=null;}
      for(const item of items){
        if(data.length===limit){hasMore=true;break;}
        const cursor=this.cursor(threadId,filter,turn.id,item.id,positions);
        firstCursor??=cursor;lastCursor=cursor;
        data.push({turnId:turn.id,item,startedAtMs:null,completedAtMs:null});
      }
      if(hasMore)break;
      if(filter||!page.nextCursor)break;
      if(data.length===limit){hasMore=true;break;}
      if(pages===9999)throw Error('Item page exceeds the native history scan limit');
      nativeCursor=page.nextCursor;
    }
    return {data,nextCursor:hasMore?lastCursor:null,backwardsCursor:firstCursor};
  }
}
