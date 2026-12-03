export const mobileLayout=window.matchMedia('(max-width:700px), (hover:none) and (pointer:coarse) and (max-width:1000px)');

// Safari's layout viewport stays tall when the keyboard covers its lower part.
// Follow only viewport events, preserving pinch zoom and avoiding refresh timers.
export function fitPhoneViewport(field) {
  const viewport=window.visualViewport;
  let frame;
  function fit() {
    frame=null;
    const root=document.documentElement;
    if (!mobileLayout.matches) {
      root.classList.remove('compact-viewport');
      root.style.removeProperty('--viewport-height');
      root.style.removeProperty('--viewport-top');
      field.style.removeProperty('height');
      return;
    }
    if (viewport && Math.abs(viewport.scale-1)>.01) return;
    const height=viewport?.height || window.innerHeight;
    root.classList.toggle('compact-viewport',height<500);
    root.style.setProperty('--viewport-height',height+'px');
    root.style.setProperty('--viewport-top',(viewport?.offsetTop || 0)+'px');
    field.style.height='0px';
    field.style.height=field.scrollHeight+'px';
  }
  function schedule() {
    if (!frame) frame=requestAnimationFrame(fit);
  }
  viewport?.addEventListener('resize',schedule);
  viewport?.addEventListener('scroll',schedule);
  window.addEventListener('resize',schedule);
  window.addEventListener('pageshow',schedule);
  mobileLayout.addEventListener('change',schedule);
  field.addEventListener('input',schedule);
  field.addEventListener('focus',schedule);
  // Programmatic draft clearing follows a completed submit, without input events.
  new MutationObserver(schedule).observe(document.getElementById('composer'),{attributes:true,subtree:true,attributeFilter:['disabled','hidden']});
  fit();
}

