/* NƏRDAX giriş efekti: qızılı hərflər bir-bir görünür, 5 saniyə dayanır, sonra yox olur. */
(function () {
  'use strict';
  var el = document.getElementById('splash');
  if (!el) return;
  if (document.documentElement.classList.contains('nosplash')) { el.remove(); return; }

  var LINES = [['Necati', 'Gasan'], ['və', 'Bərdə', 'xidməti', 'Grup']];
  var wrap = document.createElement('div');
  wrap.className = 'sp-text';
  var n = 0;
  LINES.forEach(function (words, li) {
    var line = document.createElement('div');
    line.className = 'sp-line l' + (li + 1);
    words.forEach(function (w) {
      var word = document.createElement('span');
      word.className = 'sp-word';
      Array.from(w).forEach(function (ch) {
        var s = document.createElement('span');
        s.className = 'sp-ch';
        s.textContent = ch;
        s.style.setProperty('--d', (0.5 + n * 0.07).toFixed(2) + 's');
        n++;
        word.appendChild(s);
      });
      line.appendChild(word);
    });
    wrap.appendChild(line);
  });

  function rule() { var r = document.createElement('div'); r.className = 'sp-rule'; return r; }
  var top = rule(), bottom = rule();
  bottom.style.animationDelay = '0.5s';
  el.setAttribute('aria-label', 'Necati Gasan və Bərdə xidməti Grup');
  el.append(top, wrap, bottom);

  for (var i = 0; i < 26; i++) {
    var sp = document.createElement('i');
    sp.className = 'sp-spark';
    sp.style.left = (Math.random() * 100).toFixed(1) + '%';
    sp.style.top = (Math.random() * 100).toFixed(1) + '%';
    sp.style.animationDelay = (Math.random() * 3).toFixed(2) + 's';
    sp.style.animationDuration = (2 + Math.random() * 2).toFixed(2) + 's';
    el.appendChild(sp);
  }
  // CSS 5.0 s-də solmağa başlayır (0.7 s); sonra element silinir.
  setTimeout(function () { el.remove(); }, 5900);
})();
