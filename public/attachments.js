export function imageDrafts({upload,render,notice}) {
  const files=document.getElementById('image-files'),container=document.getElementById('image-drafts'),form=document.getElementById('composer');
  const drafts=[];
  function draw(){
    container.hidden=!drafts.length;container.replaceChildren();
    form.dataset.imageCount=drafts.length;form.dataset.uploading=String(drafts.some(d=>!d.id));render();
    for(const draft of drafts){
      const card=document.createElement('div');card.className='image-draft';
      const image=document.createElement('img');image.src=draft.preview;image.alt=draft.name;
      const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Remove '+draft.name);
      remove.onclick=()=>{drafts.splice(drafts.indexOf(draft),1);URL.revokeObjectURL(draft.preview);draw();};
      card.append(image,remove);container.append(card);
    }
  }
  document.getElementById('add-images').onclick=()=>files.click();
  files.onchange=async()=>{
    for(const original of files.files){
      if(drafts.length>=4){notice('Attach up to four images.',true);break;}
      let file=original;
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)){
        try {
          const image=await createImageBitmap(file),canvas=document.createElement('canvas');
          const ratio=Math.min(1,3072/Math.max(image.width,image.height));
          canvas.width=Math.round(image.width*ratio);canvas.height=Math.round(image.height*ratio);
          canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);image.close();
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));
          if(!blob)throw Error('Conversion unavailable');file=blob;
        }catch{notice('This photo could not be opened. Choose a JPEG or PNG image.',true);continue;}
      }
      const draft={preview:URL.createObjectURL(file),name:original.name};drafts.push(draft);draw();
      try{const result=await upload(file);if(drafts.includes(draft))draft.id=result.id;}
      catch(error){if(drafts.includes(draft))drafts.splice(drafts.indexOf(draft),1);URL.revokeObjectURL(draft.preview);notice(error.message,true);}
      draw();
    }
    files.value='';
  };
  return {
    ids:()=>drafts.map(d=>d.id),
    snapshot:()=>drafts.slice(),
    restore(rows){drafts.splice(0,drafts.length,...rows);draw();},
    clear(ids){for(const draft of [...drafts])if(ids.includes(draft.id)){drafts.splice(drafts.indexOf(draft),1);URL.revokeObjectURL(draft.preview);}draw();}
  };
}
