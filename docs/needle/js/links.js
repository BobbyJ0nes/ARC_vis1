/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.

   links ~ the way between the pages. shared by needle, bench, pitch and hands, as rows.js is.

   one delivery is carried along in the address as ?d=<number>, so each page opens on the ball the
   last one was showing. a link is any <a data-way="overview|needle|bench|pitch|hands">: its address
   is filled in here.

     LINKS.asked          the delivery the address asks for, or null
     LINKS.show(id)       a page calls this when its delivery changes: the address and the links follow
     LINKS.to(name, id)   the address of another page for that delivery

   the overview is the explorer. it reads its events over http, so from a page opened off the disk the
   link goes to the published copy. everywhere else it goes to the copy beside the pages. */
(function () {
  const L = (window.LINKS = {});
  const LIVE = 'https://bobbyj0nes.github.io/ARC_vis1/';
  const q = new URLSearchParams(location.search);
  const n = Number(q.get('d'));
  L.asked = q.has('d') && Number.isFinite(n) ? n : null;
  let now = L.asked;

  L.to = function (name, id) {
    if (name === 'overview') return (location.protocol === 'file:' ? LIVE : '../index.html') + (id != null ? '#/lbw/' + id : '');
    if (name === 'hands') return '../rc/index.html';
    return '../' + name + '/index.html' + (id != null ? '?d=' + id : '');
  };
  function fill() {
    for (const a of document.querySelectorAll('a[data-way]')) a.href = L.to(a.dataset.way, now);
  }
  L.show = function (id) {
    now = id;
    fill();
    try {
      const u = new URL(location.href);
      u.searchParams.set('d', id);
      history.replaceState(null, '', u);
    } catch (e) { /* a browser that will not rewrite an address on disk: the links still carry the delivery */ }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();
