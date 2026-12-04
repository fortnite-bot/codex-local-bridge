// Both inputs are newest first. Align exact native identities, retaining tools
// missing from an older backend's message projection between their real anchors.
export function mergeHistory(saved,live){
  const a=[...saved].reverse(),b=[...live].reverse();
  const same=(left,right)=>typeof (left.item||left).id==='string'&&(left.item||left).id===(right.item||right).id&&(!left.turnId||!right.turnId||left.turnId===right.turnId);
  const lengths=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)lengths[i][j]=same(a[i-1],b[j-1])?lengths[i-1][j-1]+1:Math.max(lengths[i-1][j],lengths[i][j-1]);
  const anchors=[];let i=a.length,j=b.length;
  while(i&&j){if(same(a[i-1],b[j-1])){anchors.push([--i,--j]);}else if(lengths[i-1][j]>=lengths[i][j-1])i--;else j--;}
  anchors.reverse();const merged=[];i=0;j=0;
  for(const [x,y]of anchors){const entry={...a[x],...b[y]};if(a[x].item||b[y].item)entry.item={...(a[x].item||a[x]),...(b[y].item||b[y])};merged.push(...a.slice(i,x),...b.slice(j,y),entry);i=x+1;j=y+1;}
  merged.push(...a.slice(i),...b.slice(j));return merged.reverse();
}
