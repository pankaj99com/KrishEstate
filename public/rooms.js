'use strict';
// Interior design concepts for the public website, drawn as SVG (no external images – the CSP only allows our own files).
(() => {
  const g = (i, s, cls = 'pc') => `<g class="${cls}" style="--i:${i}">${s}</g>`;
  const r = (x, y, w, h, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`;
  const planks = (y, color) => Array.from({ length: 7 }, (_, k) => `<path d="M${k * 64 - 20} 300 L${k * 64 + 20} ${y}" stroke="${color}" stroke-width="1" opacity=".35"/>`).join('');
  const room = (wall, floor, line) => `${r(0, 0, 400, 300, wall)}${r(0, 222, 400, 78, floor)}${planks(222, line)}<path d="M0 222H400" stroke="${line}" stroke-width="3"/>`;
  const plant = (x, y, pot = '#c46a3c') => `<path d="M${x} ${y}c-14-10-20-28-10-40 8 10 12 24 10 40zM${x} ${y}c12-14 30-18 38-8-12 6-24 10-38 8zM${x} ${y}c-2-18 4-36 18-44 2 16-6 32-18 44zM${x} ${y}c-16-4-30 0-36 10 14 2 26-2 36-10z" fill="#3f7d4e"/>${r(x - 14, y, 28, 30, pot, 'rx="4"')}`;
  const lamp = (x, y, shade, glow = '#f4d58d') => `<circle class="lamp-glow" cx="${x}" cy="${y + 14}" r="26" fill="${glow}" opacity=".35"/><path d="M${x - 14} ${y + 14}h28l-6-16h-16z" fill="${shade}"/><path d="M${x} ${y + 14}v12" stroke="#5b4630" stroke-width="2"/>`;

  const ROOMS = [
    {
      key: 'living', name: 'Modern Indian living', room: 'Living room', tier: 'Signature',
      blurb: 'A fluted walnut media wall, an emerald velvet sofa and warm brass accents – designed for evenings with family and festival get-togethers.',
      palette: [['Ivory lime-wash', '#efe6d6'], ['Emerald velvet', '#0f6b57'], ['Walnut veneer', '#8a5a35'], ['Antique brass', '#c9a54a']],
      materials: ['Fluted veneer TV wall with concealed wiring', 'Cove-lit false ceiling with dimmable spots', 'Brass urli centrepiece & hand-knotted rug'],
      svg: () => room('#efe6d6', '#c9a27a', '#9b7650')
        + g(0, `${r(150, 38, 210, 156, '#8a5a35', 'rx="6"')}${Array.from({ length: 13 }, (_, k) => `<path d="M${160 + k * 15} 44v144" stroke="#6d4528" stroke-width="3"/>`).join('')}`)
        + g(1, `${r(196, 76, 118, 66, '#16201d', 'rx="4"')}${r(200, 80, 110, 58, '#23413a', 'rx="2"')}<path d="M206 130l30-26 22 18 18-12 30 20z" fill="#2f5a50"/>`)
        + g(2, `${r(170, 172, 170, 22, '#5b3a22', 'rx="4"')}${r(176, 194, 6, 10, '#3d2817')}${r(328, 194, 6, 10, '#3d2817')}<circle cx="300" cy="166" r="7" fill="#c9a54a"/>`)
        + g(3, `<path d="M80 0v52" stroke="#5b4630" stroke-width="2"/>${lamp(80, 46, '#c9a54a')}`)
        + g(4, `<ellipse cx="200" cy="268" rx="170" ry="24" fill="#e8dcc2"/><ellipse cx="200" cy="268" rx="140" ry="16" fill="none" stroke="#c9a54a" stroke-width="2" stroke-dasharray="6 6"/>`)
        + g(5, `${r(20, 168, 176, 44, '#0f6b57', 'rx="14"')}${r(12, 198, 192, 36, '#0b5847', 'rx="12"')}${r(6, 186, 22, 50, '#0b4a3d', 'rx="8"')}${r(188, 186, 22, 50, '#0b4a3d', 'rx="8"')}${r(40, 176, 36, 26, '#e9cd7e', 'rx="6"')}${r(140, 176, 36, 26, '#f6efe0', 'rx="6"')}`)
        + g(6, `<ellipse cx="262" cy="244" rx="52" ry="10" fill="#d9c49b"/>${r(232, 244, 4, 18, '#8a5a35')}${r(288, 244, 4, 18, '#8a5a35')}<path d="M248 238a14 7 0 0 0 28 0z" fill="#c9a54a"/><circle cx="256" cy="236" r="3" fill="#f43f5e"/><circle cx="266" cy="235" r="3" fill="#f59e0b"/>`)
        + g(7, plant(372, 192)),
    },
    {
      key: 'bedroom', name: 'Calm master suite', room: 'Bedroom', tier: 'Signature',
      blurb: 'Soft dusk-blue upholstery, oak tones and layered linen – a hotel-like retreat with full-height wardrobes and blackout curtains.',
      palette: [['Mist grey', '#e7ecef'], ['Dusk blue', '#6b7f99'], ['Natural oak', '#d8c3a5'], ['Sand linen', '#d6c2a1']],
      materials: ['Upholstered panel headboard with reading lights', 'Sliding wardrobes with soft-close fittings', 'Sheer + blackout double curtains'],
      svg: () => room('#e7ecef', '#b48a64', '#8c6845')
        + g(0, `${r(24, 36, 96, 128, '#cfe3ee', 'rx="4"')}<path d="M72 36v128M24 100h96" stroke="#fff" stroke-width="4"/><circle cx="96" cy="64" r="10" fill="#fff5d6"/>${r(14, 28, 22, 150, '#f4efe6', 'rx="6"')}${r(108, 28, 22, 150, '#f4efe6', 'rx="6"')}${r(10, 24, 124, 6, '#8c6845', 'rx="3"')}`)
        + g(1, `${r(150, 96, 180, 92, '#6b7f99', 'rx="12"')}${[180, 210, 240, 270, 300].map((x) => `<path d="M${x} 102v80" stroke="#5a6d86" stroke-width="2"/>`).join('')}`)
        + g(2, `${r(136, 176, 208, 54, '#f7f4ee', 'rx="8"')}${r(136, 200, 208, 30, '#d6c2a1', 'rx="6"')}${r(160, 166, 60, 22, '#fff', 'rx="8"')}${r(260, 166, 60, 22, '#fff', 'rx="8"')}${r(150, 196, 180, 4, '#c9a54a')}`)
        + g(3, `${r(100, 186, 32, 40, '#d8c3a5', 'rx="4"')}${r(348, 186, 32, 40, '#d8c3a5', 'rx="4"')}${lamp(116, 160, '#f1e4cc')}${lamp(364, 160, '#f1e4cc')}`)
        + g(4, `${r(200, 42, 80, 44, '#fff', 'rx="3"')}${r(206, 48, 68, 32, '#c9d7c9')}<path d="M206 80l20-18 14 10 12-8 22 16z" fill="#8aa68f"/>`)
        + g(5, `${r(344, 30, 50, 140, '#d8c3a5', 'rx="4"')}<path d="M369 34v132" stroke="#b9a07e" stroke-width="2"/>${r(360, 90, 3, 20, '#8c6845')}${r(375, 90, 3, 20, '#8c6845')}`),
    },
    {
      key: 'kitchen', name: 'Emerald modular kitchen', room: 'Kitchen', tier: 'Luxe',
      blurb: 'Deep-green handle-less shutters, a quartz island and a built-in chimney – smart storage for every masala dabba and pressure cooker.',
      palette: [['Emerald matte', '#1f4d45'], ['Quartz white', '#e9e4da'], ['Oak island', '#a87b52'], ['Brushed steel', '#b8bcc0']],
      materials: ['Handle-less soft-close shutters & tall pantry', 'Quartz countertop with island seating', 'Auto-clean chimney & built-in hob'],
      svg: () => room('#f4f1ea', '#a7a39a', '#86827a')
        + g(0, `${r(20, 100, 360, 56, '#e3d7c3')}${Array.from({ length: 12 }, (_, k) => `<path d="M${20 + k * 30} 100v56" stroke="#d2c3a8"/>`).join('')}<path d="M20 128h360" stroke="#d2c3a8"/>`)
        + g(1, `${r(20, 34, 260, 62, '#1f4d45', 'rx="4"')}${[85, 150, 215].map((x) => `<path d="M${x} 38v54" stroke="#16392f" stroke-width="2"/>`).join('')}${r(20, 92, 260, 4, '#c9a54a')}`)
        + g(2, `${r(312, 16, 20, 46, '#b8bcc0')}<path d="M298 62h48l18 34h-84z" fill="#c8ccd0"/>`)
        + g(3, `${r(16, 154, 368, 8, '#e9e4da')}${r(20, 162, 360, 60, '#1f4d45')}${[80, 140, 200, 260, 320].map((x) => `<path d="M${x} 166v52" stroke="#16392f" stroke-width="2"/>`).join('')}${r(300, 148, 50, 6, '#2b2b2b', 'rx="2"')}`)
        + g(4, `${r(104, 236, 192, 8, '#e9e4da', 'rx="2"')}${r(110, 244, 180, 50, '#a87b52')}${[150, 200, 250].map((x) => `<path d="M${x} 248v42" stroke="#8a6340" stroke-width="2"/>`).join('')}`)
        + g(5, `${[150, 200, 250].map((x) => `<path d="M${x} 0v170" stroke="#333" stroke-width="1.5"/><path d="M${x - 10} 178a10 10 0 0 1 20 0z" fill="#1c1c1c"/><circle class="lamp-glow" cx="${x}" cy="186" r="16" fill="#f4d58d" opacity=".4"/>`).join('')}`)
        + g(6, `${r(70, 238, 4, 56, '#333')}${r(56, 232, 32, 8, '#c9a54a', 'rx="4"')}${r(326, 238, 4, 56, '#333')}${r(312, 232, 32, 8, '#c9a54a', 'rx="4"')}${plant(40, 124, '#e9e4da')}`),
    },
    {
      key: 'pooja', name: 'Carved pooja unit', room: 'Pooja space', tier: 'Signature',
      blurb: 'A teak mandir with CNC-cut jaali doors, a marble base and soft back-lighting – peaceful, Vastu-aware and built to fit even compact homes.',
      palette: [['Temple cream', '#f3e7d3'], ['Teak', '#7a4a26'], ['Marble', '#efe9df'], ['Marigold', '#f59e0b']],
      materials: ['Teak frame with CNC jaali doors', 'Back-lit arch & brass bells', 'Marble base with drawer for pooja items'],
      svg: () => room('#f3e7d3', '#e8e2d6', '#c9bfae')
        + g(0, `${r(116, 32, 168, 190, '#7a4a26', 'rx="8"')}<path d="M140 222V118a60 60 0 0 1 120 0v104z" fill="#fdf3dc"/><path d="M140 222V118a60 60 0 0 1 120 0v104z" fill="none" stroke="#c9a54a" stroke-width="3"/>`)
        + g(1, `${[[84, 56], [284, 56]].map(([x, y]) => `${r(x, y, 32, 166, '#946036', 'rx="4"')}${Array.from({ length: 6 }, (_, k) => `<path d="M${x + 16} ${y + 12 + k * 26}l10 10-10 10-10-10z" fill="none" stroke="#f3e7d3" stroke-width="1.5"/>`).join('')}`).join('')}`)
        + g(2, `${Array.from({ length: 9 }, (_, k) => `<path d="M${124 + k * 18} 34l9 16 9-16z" fill="${k % 2 ? '#f59e0b' : '#16a34a'}"/>`).join('')}`)
        + g(3, `${[170, 230].map((x) => `<path d="M${x} 64v22" stroke="#c9a54a" stroke-width="1.5"/><path d="M${x - 7} 96a7 8 0 0 1 14 0z" fill="#c9a54a"/>`).join('')}`)
        + g(4, `${r(150, 184, 100, 8, '#c9a54a', 'rx="2"')}<circle class="lamp-glow" cx="200" cy="168" r="30" fill="#f4d58d" opacity=".5"/><ellipse cx="200" cy="182" rx="12" ry="4" fill="#b45309"/><path class="flame" d="M200 160c-5 8-5 14 0 18 5-4 5-10 0-18z" fill="#f59e0b"/>`)
        + g(5, `${r(108, 222, 184, 20, '#efe9df', 'rx="3"')}<path d="M108 232h184" stroke="#d6cdbd"/><circle cx="200" cy="268" r="22" fill="none" stroke="#f59e0b" stroke-width="3"/>${Array.from({ length: 8 }, (_, k) => { const a = (k * Math.PI) / 4; return `<circle cx="${(200 + Math.cos(a) * 30).toFixed(1)}" cy="${(268 + Math.sin(a) * 12).toFixed(1)}" r="5" fill="${k % 2 ? '#f43f5e' : '#f59e0b'}"/>`; }).join('')}`),
    },
    {
      key: 'kids', name: 'Starry kids’ room', room: 'Kids’ room', tier: 'Essential',
      blurb: 'A space-saving bunk bed, a study nook with a reading lamp and a night-sky feature wall – playful now and easy to grow up with.',
      palette: [['Butter yellow', '#fdf3e1'], ['Ocean blue', '#3b82f6'], ['Coral', '#f97316'], ['Birch ply', '#e3c9a0']],
      materials: ['Bunk bed with storage steps', 'Study desk with pin-board & book ledges', 'Glow-in-the-dark star ceiling'],
      svg: () => room('#fdf3e1', '#d7b98e', '#b69565')
        + g(0, `${r(0, 0, 400, 80, '#1e3a8a')}${Array.from({ length: 16 }, (_, k) => `<circle class="twk" style="--i:${k}" cx="${(k * 53) % 400 + 10}" cy="${((k * 29) % 64) + 8}" r="${k % 3 ? 1.8 : 3}" fill="#fde68a"/>`).join('')}<circle cx="340" cy="34" r="16" fill="#fde68a"/><circle cx="348" cy="28" r="14" fill="#1e3a8a"/>`)
        + g(1, `${r(20, 96, 12, 130, '#e3c9a0')}${r(170, 96, 12, 130, '#e3c9a0')}${r(26, 120, 150, 26, '#3b82f6', 'rx="6"')}${r(26, 186, 150, 26, '#f97316', 'rx="6"')}${r(30, 112, 34, 12, '#fff', 'rx="5"')}${r(30, 178, 34, 12, '#fff', 'rx="5"')}${r(26, 146, 150, 8, '#e3c9a0')}${r(26, 212, 150, 8, '#e3c9a0')}`)
        + g(2, `${[0, 1, 2, 3].map((k) => r(184, 130 + k * 24, 28, 22, ['#22c55e', '#f59e0b', '#ec4899', '#3b82f6'][k], 'rx="3"')).join('')}`)
        + g(3, `${r(250, 160, 130, 8, '#e3c9a0', 'rx="2"')}${r(256, 168, 6, 54, '#e3c9a0')}${r(368, 168, 6, 54, '#e3c9a0')}${r(300, 168, 74, 26, '#e3c9a0')}${lamp(276, 136, '#3b82f6')}`)
        + g(4, `${r(260, 96, 120, 8, '#e3c9a0')}${['#ef4444', '#22c55e', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899'].map((c, k) => r(266 + k * 14, 74 + (k % 2) * 4, 10, 22 - (k % 2) * 4, c, 'rx="1"')).join('')}<circle cx="356" cy="86" r="9" fill="#22c55e"/>`)
        + g(5, `<ellipse cx="270" cy="262" rx="90" ry="18" fill="#fca5a5" opacity=".6"/><ellipse cx="270" cy="262" rx="60" ry="11" fill="#fde68a" opacity=".8"/>`),
    },
    {
      key: 'balcony', name: 'Balcony garden lounge', room: 'Balcony', tier: 'Essential',
      blurb: 'Deck tiles, a hanging cane swing, vertical planters and warm lanterns turn a bare balcony into your favourite morning-chai spot.',
      palette: [['Sunrise sky', '#f6e7c8'], ['Teak deck', '#a0704b'], ['Cane', '#c9a27a'], ['Fern green', '#3f7d4e']],
      materials: ['Interlocking deck tiles', 'Hanging cane swing with cushions', 'Vertical planters & weather-proof lanterns'],
      svg: () => `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cde7e4"/><stop offset="1" stop-color="#f6e7c8"/></linearGradient></defs>${r(0, 0, 400, 300, 'url(#sky)')}`
        + g(0, `<circle class="lamp-glow" cx="300" cy="90" r="34" fill="#fde68a" opacity=".7"/><circle cx="300" cy="90" r="20" fill="#fbbf24"/>`)
        + g(1, `${[[10, 110, 40], [56, 80, 34], [96, 120, 30], [132, 70, 44], [182, 100, 36], [224, 60, 40], [270, 118, 30], [306, 90, 38], [350, 112, 44]].map(([x, y, w]) => r(x, y, w, 150 - y + 72, '#9db8b3')).join('')}`)
        + g(2, `${r(0, 0, 400, 18, '#ece3d3')}${r(0, 222, 400, 78, '#a0704b')}${Array.from({ length: 8 }, (_, k) => `<path d="M0 ${232 + k * 10}H400" stroke="#875b3a" stroke-width="1.5"/>`).join('')}`)
        + g(3, `${r(0, 150, 400, 72, '#ffffff', 'opacity=".28"')}<path d="M0 150H400" stroke="#5b4630" stroke-width="4"/>${[60, 140, 220, 300, 380].map((x) => `<path d="M${x} 150v72" stroke="#5b4630" stroke-width="3"/>`).join('')}`)
        + g(4, `<path d="M120 18v70" stroke="#5b4630" stroke-width="2"/><ellipse cx="120" cy="150" rx="44" ry="62" fill="#c9a27a"/><ellipse cx="120" cy="156" rx="32" ry="46" fill="#f3e7d3"/>${r(94, 168, 52, 22, '#0f6b57', 'rx="10"')}${r(102, 150, 22, 18, '#e9cd7e', 'rx="6"')}`)
        + g(5, `${plant(250, 192)}${plant(300, 196, '#e9e4da')}${plant(352, 188)}`)
        + g(6, `${[200, 386].map((x) => `<path d="M${x} 18v36" stroke="#5b4630"/>${r(x - 8, 54, 16, 22, '#1c1c1c', 'rx="3"')}<circle class="lamp-glow" cx="${x}" cy="65" r="12" fill="#fde68a" opacity=".6"/>`).join('')}`),
    },
  ];
  window.KrishRooms = ROOMS.map((rm) => ({ ...rm, markup: `<svg viewBox="0 0 400 300" role="img" aria-label="${rm.name} illustration">${rm.svg()}</svg>` }));
})();
