import * as THREE from 'three';
import { NET, TABLE } from '../game/constants';

export interface ArenaScoreDisplay {
  nearPoints: number;
  farPoints: number;
  nearGames: number;
  farGames: number;
  nearCode: string;
  farCode: string;
}

/**
 * Builds the dark Grand Slam stadium ("TAIPEI ARENA"), lighting, volumetric beams,
 * animated perimeter LED boards, tournament teal court mat, ITTF table, fine-mesh net,
 * terraced spectator stands, and side umpire desk with live score flipboard.
 */
export class ArenaBuilder {
  readonly group = new THREE.Group();
  private ledTextures: THREE.CanvasTexture[] = [];
  private netMesh!: THREE.Mesh;
  private netShake = 0;
  private flipCanvas!: HTMLCanvasElement;
  private flipCtx!: CanvasRenderingContext2D;
  private flipTexture!: THREE.CanvasTexture;
  private lastScoreKey = '';

  constructor() {
    this.buildLighting();
    this.buildFloor();
    this.buildTable();
    this.buildNet();
    this.buildPerimeterLEDs();
    this.buildHeroBackdrop();
    this.buildStadiumStands();
    this.buildOverheadRig();
    this.buildUmpireDesk();
  }

  private buildLighting(): void {
    // Subtle dark stadium ambient/hemisphere fill so models never turn pitch black
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0b2530, 0.72);
    this.group.add(hemi);

    // Primary overhead broadcast spotlight focused squarely on the central table & players
    const mainSpot = new THREE.SpotLight(0xfff9f0, 95, 24, Math.PI / 3.4, 0.55, 1.35);
    mainSpot.position.set(0.4, 7.6, 1.2);
    mainSpot.target.position.set(0, TABLE.height, 0);
    mainSpot.castShadow = true;
    mainSpot.shadow.mapSize.set(2048, 2048);
    mainSpot.shadow.camera.near = 2.5;
    mainSpot.shadow.camera.far = 14;
    mainSpot.shadow.bias = -0.0004;
    mainSpot.shadow.normalBias = 0.015;
    this.group.add(mainSpot, mainSpot.target);

    // Secondary front-fill directional key light for crisp athlete readability
    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.15);
    keyLight.position.set(-2.5, 5.8, 4.2);
    this.group.add(keyLight);

    // Dramatic cool cyan/blue rim light from behind the far court (broadcast silhouette pop)
    const farRim = new THREE.SpotLight(0x38bdf8, 42, 18, Math.PI / 2.8, 0.7, 1.5);
    farRim.position.set(0, 5.0, -5.8);
    farRim.target.position.set(0, 1.1, 0);
    this.group.add(farRim, farRim.target);

    // Warm crimson/gold accent glow from the arena LEDs on side walls
    const sideAccentL = new THREE.PointLight(0xe11d48, 12, 11, 1.8);
    sideAccentL.position.set(-4.8, 1.4, -0.5);
    const sideAccentR = new THREE.PointLight(0x2563eb, 12, 11, 1.8);
    sideAccentR.position.set(4.8, 1.4, -0.5);
    this.group.add(sideAccentL, sideAccentR);
  }

  private buildFloor(): void {
    // Outer dark arena concrete surround
    const surroundGeo = new THREE.PlaneGeometry(40, 40);
    const surroundMat = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      roughness: 0.85,
      metalness: 0.15,
    });
    const surround = new THREE.Mesh(surroundGeo, surroundMat);
    surround.rotation.x = -Math.PI / 2;
    surround.position.y = -0.008;
    surround.receiveShadow = true;
    this.group.add(surround);

    // Outer tournament red-burgundy/slate court apron (gives crisp contrast around the teal mat)
    const apronGeo = new THREE.PlaneGeometry(11.4, 15.2);
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x161d2f,
      roughness: 0.52,
      metalness: 0.12,
    });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.003;
    apron.receiveShadow = true;
    this.group.add(apron);

    // Main tournament teal/blue court floor mat with canvas texture (subtle grain + boundary lines)
    const matCanvas = document.createElement('canvas');
    matCanvas.width = 1024;
    matCanvas.height = 1408;
    const ctx = matCanvas.getContext('2d')!;

    // Rich tournament teal-blue gradient
    const grad = ctx.createRadialGradient(512, 704, 80, 512, 704, 780);
    grad.addColorStop(0, '#0f827c');
    grad.addColorStop(0.65, '#0b6a68');
    grad.addColorStop(1, '#084e52');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, matCanvas.width, matCanvas.height);

    // Subtle matte sports-floor grain
    ctx.fillStyle = 'rgba(255,255,255,0.022)';
    for (let i = 0; i < 4200; i++) {
      const gx = (i * 73) % matCanvas.width;
      const gy = (i * 197) % matCanvas.height;
      ctx.fillRect(gx, gy, 2, 2);
    }

    // Crisp white boundary lines
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.lineWidth = 8;
    ctx.strokeRect(42, 42, matCanvas.width - 84, matCanvas.height - 84);

    // Subtle inner playing box guide & centre line
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
    ctx.lineWidth = 4;
    ctx.strokeRect(140, 140, matCanvas.width - 280, matCanvas.height - 280);
    ctx.beginPath();
    ctx.moveTo(42, matCanvas.height / 2);
    ctx.lineTo(matCanvas.width - 42, matCanvas.height / 2);
    ctx.stroke();

    // Subtle "TAIPEI ARENA" court watermark near the far & near baselines
    ctx.save();
    ctx.font = '800 34px "Inter", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.textAlign = 'center';
    ctx.letterSpacing = '6px';
    ctx.fillText('TAIPEI ARENA  •  WTT GRAND SMASH', matCanvas.width / 2, 108);
    ctx.fillText('TAIPEI ARENA  •  WTT GRAND SMASH', matCanvas.width / 2, matCanvas.height - 80);
    ctx.restore();

    const matTex = new THREE.CanvasTexture(matCanvas);
    matTex.colorSpace = THREE.SRGBColorSpace;
    matTex.anisotropy = 8;

    const floorGeo = new THREE.PlaneGeometry(7.8, 10.8);
    const floorMat = new THREE.MeshStandardMaterial({
      map: matTex,
      roughness: 0.34,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    this.group.add(floor);
  }

  private buildTable(): void {
    const tableGroup = new THREE.Group();

    // High-res tournament deep navy/blue satin top texture with ITTF 2cm white border & 3mm center line
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 2048;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#132a57');
    grad.addColorStop(0.5, '#19376d');
    grad.addColorStop(1, '#132a57');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle micro-matte texture
    ctx.fillStyle = 'rgba(255,255,255,0.015)';
    for (let i = 0; i < 3000; i++) {
      ctx.fillRect((i * 89) % canvas.width, (i * 233) % canvas.height, 2, 2);
    }

    // ITTF 2cm border lines (width 1.525m => 2cm ~ 13.4px)
    const borderPx = 15;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvas.width, borderPx);
    ctx.fillRect(0, canvas.height - borderPx, canvas.width, borderPx);
    ctx.fillRect(0, 0, borderPx, canvas.height);
    ctx.fillRect(canvas.width - borderPx, 0, borderPx, canvas.height);

    // 3mm white center line for doubles
    ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.fillRect(canvas.width / 2 - 2.5, borderPx, 5, canvas.height - borderPx * 2);

    const topTex = new THREE.CanvasTexture(canvas);
    topTex.colorSpace = THREE.SRGBColorSpace;
    topTex.anisotropy = 8;

    const sideMat = new THREE.MeshStandardMaterial({
      color: 0x0e1c3a,
      roughness: 0.4,
      metalness: 0.35,
    });
    const topMat = new THREE.MeshStandardMaterial({
      map: topTex,
      roughness: 0.34,
      metalness: 0.08,
    });

    // Tabletop slab
    const topGeo = new THREE.BoxGeometry(TABLE.width, TABLE.thickness, TABLE.length);
    const topMesh = new THREE.Mesh(topGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
    topMesh.position.y = TABLE.height - TABLE.thickness / 2;
    topMesh.castShadow = true;
    topMesh.receiveShadow = true;
    tableGroup.add(topMesh);

    // Tournament branded side apron rail with crimson accent stripe
    const apronMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.38, metalness: 0.55 });
    const apronGeo = new THREE.BoxGeometry(TABLE.width - 0.08, 0.065, TABLE.length - 0.08);
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.position.y = TABLE.height - TABLE.thickness - 0.032;
    apron.castShadow = true;
    tableGroup.add(apron);

    // Crimson side trim strip on table apron (like pro WTT tables)
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      emissive: 0x881337,
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.3,
    });
    for (const sx of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.016, TABLE.length - 0.22), trimMat);
      strip.position.set(sx * (TABLE.width / 2 - 0.038), TABLE.height - TABLE.thickness - 0.032, 0);
      tableGroup.add(strip);
    }

    // Modern pro-style angled dark gunmetal undercarriage legs
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.32, metalness: 0.78 });
    const accentMetal = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.28, metalness: 0.85 });
    const legH = TABLE.height - TABLE.thickness - 0.06;

    // Two sculpted A-frame pedestals (near & far halves)
    for (const sz of [-1, 1]) {
      const zBase = sz * 0.78;
      // Left & right angled legs
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.055, legH, 0.075), metalMat);
        leg.position.set(sx * 0.54, legH / 2, zBase);
        leg.rotation.x = sz * 0.14;
        leg.castShadow = true;
        leg.receiveShadow = true;
        tableGroup.add(leg);

        // Floor foot pad
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.025, 16), accentMetal);
        foot.position.set(sx * 0.54, 0.0125, zBase + sz * 0.045);
        tableGroup.add(foot);
      }
      // Horizontal crossbeam connecting legs
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.055, 0.055), metalMat);
      beam.position.set(0, 0.24, zBase + sz * 0.018);
      beam.castShadow = true;
      tableGroup.add(beam);

      // Center decorative triangular gusset panel
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 0.024), accentMetal);
      panel.position.set(0, 0.44, zBase - sz * 0.015);
      tableGroup.add(panel);
    }

    // Longitudinal tie bar joining the two pedestals
    for (const sx of [-0.42, 0.42]) {
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.56), metalMat);
      tie.position.set(sx, 0.24, 0);
      tableGroup.add(tie);
    }

    this.group.add(tableGroup);
  }

  private buildNet(): void {
    const netGroup = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.85 });

    // Clamps & vertical posts at ±NET.halfLength
    for (const sx of [-1, 1]) {
      const postX = sx * NET.halfLength;
      // Vertical post
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, NET.height + 0.05, 12), postMat);
      post.position.set(postX, TABLE.height + NET.height / 2 - 0.015, 0);
      post.castShadow = true;
      netGroup.add(post);

      // Horizontal clamp arm reaching table edge
      const armLen = NET.halfLength - TABLE.halfWidth + 0.04;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.022, 0.03), postMat);
      arm.position.set(sx * (TABLE.halfWidth + (NET.halfLength - TABLE.halfWidth) / 2 - 0.01), TABLE.height - 0.018, 0);
      netGroup.add(arm);
    }

    // Procedural fine-mesh canvas texture for the net + crisp white top tape
    const nc = document.createElement('canvas');
    nc.width = 512;
    nc.height = 128;
    const nctx = nc.getContext('2d')!;
    nctx.clearRect(0, 0, nc.width, nc.height);

    // Subtle dark backing + fine grid
    nctx.fillStyle = 'rgba(10, 15, 28, 0.26)';
    nctx.fillRect(0, 16, nc.width, nc.height - 16);
    nctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
    nctx.lineWidth = 1.4;
    for (let x = 0; x <= nc.width; x += 8) {
      nctx.beginPath();
      nctx.moveTo(x, 16);
      nctx.lineTo(x, nc.height);
      nctx.stroke();
    }
    for (let y = 16; y <= nc.height; y += 8) {
      nctx.beginPath();
      nctx.moveTo(0, y);
      nctx.lineTo(nc.width, y);
      nctx.stroke();
    }
    // Crisp ITTF white top tape (15mm)
    nctx.fillStyle = '#f8fafc';
    nctx.fillRect(0, 0, nc.width, 15);
    nctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
    nctx.fillRect(0, 15, nc.width, 2);

    const netTex = new THREE.CanvasTexture(nc);
    netTex.colorSpace = THREE.SRGBColorSpace;
    netTex.wrapS = THREE.RepeatWrapping;

    const netGeo = new THREE.PlaneGeometry(NET.halfLength * 2, NET.height, 24, 2);
    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      transparent: true,
      side: THREE.DoubleSide,
      roughness: 0.65,
      metalness: 0.05,
      depthWrite: false,
    });
    this.netMesh = new THREE.Mesh(netGeo, netMat);
    this.netMesh.position.set(0, TABLE.height + NET.height / 2, 0);
    netGroup.add(this.netMesh);

    this.group.add(netGroup);
  }

  private createLEDTexture(reverse = false): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;

    const slides = [
      { bg1: '#0f172a', bg2: '#1e3a8a', accent: '#38bdf8', text: 'TAIPEI ARENA', sub: 'GRAND SLAM' },
      { bg1: '#7f1d1d', bg2: '#be123c', accent: '#fbbf24', text: 'WTT GRAND SMASH', sub: 'OFFICIAL TABLE' },
      { bg1: '#0c4a6e', bg2: '#0369a1', accent: '#22d3ee', text: 'PRO SPIN', sub: 'CARBON SERIES' },
      { bg1: '#1e1b4b', bg2: '#4338ca', accent: '#f43f5e', text: 'TAIWAN OPEN', sub: 'MEN SINGLES' },
    ];
    if (reverse) slides.reverse();

    const segW = canvas.width / slides.length;
    slides.forEach((s, idx) => {
      const x0 = idx * segW;
      const g = ctx.createLinearGradient(x0, 0, x0 + segW, canvas.height);
      g.addColorStop(0, s.bg1);
      g.addColorStop(1, s.bg2);
      ctx.fillStyle = g;
      ctx.fillRect(x0, 0, segW, canvas.height);

      // Diagonal broadcast graphic stripe
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(x0 + segW - 110, 0);
      ctx.lineTo(x0 + segW - 35, 0);
      ctx.lineTo(x0 + segW - 95, canvas.height);
      ctx.lineTo(x0 + segW - 170, canvas.height);
      ctx.closePath();
      ctx.fill();

      // Top & bottom glowing LED trim bars
      ctx.fillStyle = s.accent;
      ctx.fillRect(x0, 0, segW, 8);
      ctx.fillRect(x0, canvas.height - 6, segW, 6);

      // Accent emblem diamond
      ctx.save();
      ctx.translate(x0 + 54, canvas.height / 2);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = s.accent;
      ctx.fillRect(-16, -16, 32, 32);
      ctx.restore();

      // Bold broadcast typography
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 54px "Inter", "Segoe UI", system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.text, x0 + 96, canvas.height / 2 - 12);

      ctx.fillStyle = s.accent;
      ctx.font = '700 22px "Inter", system-ui, sans-serif';
      ctx.fillText(s.sub, x0 + 98, canvas.height / 2 + 34);

      // Divider bar
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(x0 + segW - 3, 12, 3, canvas.height - 24);
    });

    // Subtle LED scanline texture
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let y = 0; y < canvas.height; y += 4) {
      ctx.fillRect(0, y, canvas.width, 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(1.5, 1);
    this.ledTextures.push(tex);
    return tex;
  }

  private buildPerimeterLEDs(): void {
    const boardH = 0.72;
    const boardThick = 0.14;
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.4, metalness: 0.6 });

    const backTex = this.createLEDTexture(false);
    const sideTex = this.createLEDTexture(true);

    const makeLEDMat = (tex: THREE.CanvasTexture) =>
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.92,
        roughness: 0.25,
        metalness: 0.1,
      });

    const backMat = makeLEDMat(backTex);
    const sideMat = makeLEDMat(sideTex);

    // Far perimeter wall (behind opponent, visible in BROADCAST & OVER_SHOULDER)
    const farBoard = new THREE.Mesh(
      new THREE.BoxGeometry(10.8, boardH, boardThick),
      [housingMat, housingMat, housingMat, housingMat, backMat, housingMat],
    );
    farBoard.position.set(0, boardH / 2, -5.4);
    this.group.add(farBoard);

    // Near perimeter wall (behind human player, visible from side views)
    const nearBoard = new THREE.Mesh(
      new THREE.BoxGeometry(10.8, boardH, boardThick),
      [housingMat, housingMat, housingMat, housingMat, housingMat, backMat],
    );
    nearBoard.position.set(0, boardH / 2, 5.8);
    this.group.add(nearBoard);

    // Left perimeter wall
    const leftBoard = new THREE.Mesh(
      new THREE.BoxGeometry(boardThick, boardH, 11.2),
      [sideMat, housingMat, housingMat, housingMat, housingMat, housingMat],
    );
    leftBoard.position.set(-4.6, boardH / 2, 0.2);
    this.group.add(leftBoard);

    // Right perimeter wall
    const rightBoard = new THREE.Mesh(
      new THREE.BoxGeometry(boardThick, boardH, 11.2),
      [housingMat, sideMat, housingMat, housingMat, housingMat, housingMat],
    );
    rightBoard.position.set(4.6, boardH / 2, 0.2);
    this.group.add(rightBoard);
  }

  private buildHeroBackdrop(): void {
    // Iconic broadcast centerpiece backdrop behind the far LED boards (matching Jakarta Senayan style)
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 384;
    const ctx = c.getContext('2d')!;

    const g = ctx.createLinearGradient(0, 0, 0, c.height);
    g.addColorStop(0, '#991b1b');
    g.addColorStop(0.55, '#7f1d1d');
    g.addColorStop(1, '#3b0712');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle geometric chevron pattern
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 14;
    for (let x = -200; x < c.width + 200; x += 90) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 120, c.height);
      ctx.stroke();
    }

    // Top gold bar & badge
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(0, 0, c.width, 8);
    ctx.fillRect(0, c.height - 8, c.width, 8);

    ctx.fillStyle = 'rgba(254, 240, 138, 0.9)';
    ctx.font = '700 28px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('WTT GRAND SMASH  •  2026', c.width / 2, 92);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 84px "Inter", system-ui, sans-serif';
    ctx.fillText('TAIPEI ARENA', c.width / 2, 200);

    ctx.fillStyle = '#fda4af';
    ctx.font = '700 36px "Inter", system-ui, sans-serif';
    ctx.fillText('TAIWAN', c.width / 2, 280);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;

    const backdropMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.55,
      roughness: 0.4,
    });
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.85), backdropMat);
    backdrop.position.set(0, 1.92, -6.35);
    this.group.add(backdrop);

    // Dark side wing banners flanking the centerpiece
    const wingMat = new THREE.MeshStandardMaterial({ color: 0x0b101d, roughness: 0.7 });
    for (const sx of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 2.2), wingMat);
      wing.position.set(sx * 5.6, 2.1, -6.32);
      this.group.add(wing);
    }
  }

  private buildStadiumStands(): void {
    const tierMat = new THREE.MeshStandardMaterial({ color: 0x0a0f1c, roughness: 0.85, metalness: 0.1 });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.25,
      roughness: 0.5,
    });

    // Terraced seating tiers around far, left, and right sides
    const tiers = 6;
    for (let i = 0; i < tiers; i++) {
      const y = 1.0 + i * 0.72;
      const depthFar = -6.8 - i * 1.05;
      const farTier = new THREE.Mesh(new THREE.BoxGeometry(22, 0.7, 1.0), tierMat);
      farTier.position.set(0, y, depthFar);
      this.group.add(farTier);

      for (const sx of [-1, 1]) {
        const sideTier = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.7, 18), tierMat);
        sideTier.position.set(sx * (6.2 + i * 1.05), y, -0.5);
        this.group.add(sideTier);
      }
    }

    // Glowing arena fascia ribbon strip between lower and upper bowl
    const ribbonFar = new THREE.Mesh(new THREE.BoxGeometry(18, 0.14, 0.08), railMat);
    ribbonFar.position.set(0, 3.35, -8.3);
    this.group.add(ribbonFar);

    for (const sx of [-1, 1]) {
      const ribbonSide = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 15), railMat);
      ribbonSide.position.set(sx * 7.6, 3.35, -0.5);
      this.group.add(ribbonSide);
    }

    // Subtle seated crowd bokeh & spectator silhouettes via InstancedMesh (lightweight, high atmosphere)
    const seatCount = 460;
    const seatGeo = new THREE.SphereGeometry(0.16, 6, 5);
    const seatMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 });
    const seats = new THREE.InstancedMesh(seatGeo, seatMat, seatCount);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const palette = [0x1e293b, 0x334155, 0x1e3a5f, 0x4c1d3d, 0x3f2e3e, 0x263447];

    let idx = 0;
    for (let i = 0; i < seatCount; i++) {
      const section = i % 3; // 0: far, 1: left, 2: right
      const tier = Math.floor((i * 7) % tiers);
      const frac = ((i * 137.5) % 100) / 100 - 0.5;
      if (section === 0) {
        const x = frac * 17;
        // leave space behind hero backdrop in lower 2 tiers
        if (tier < 2 && Math.abs(x) < 3.2) continue;
        dummy.position.set(x, 1.48 + tier * 0.72, -6.7 - tier * 1.05);
      } else {
        const sx = section === 1 ? -1 : 1;
        dummy.position.set(sx * (6.1 + tier * 1.05), 1.48 + tier * 0.72, frac * 14 - 0.5);
      }
      dummy.scale.set(1.1, 1.35, 0.9);
      dummy.updateMatrix();
      seats.setMatrixAt(idx, dummy.matrix);
      color.setHex(palette[i % palette.length]);
      seats.setColorAt(idx, color);
      idx++;
    }
    seats.count = idx;
    seats.instanceMatrix.needsUpdate = true;
    if (seats.instanceColor) seats.instanceColor.needsUpdate = true;
    this.group.add(seats);

    // Subtle floating stadium ambiance lights (camera flashes / warm exit lamps in upper bowl)
    const bokehGeo = new THREE.BufferGeometry();
    const bokehPos: number[] = [];
    const bokehCol: number[] = [];
    for (let i = 0; i < 120; i++) {
      const side = i % 3;
      const tier = 2 + (i % 4);
      const spread = (((i * 9301 + 49297) % 233280) / 233280 - 0.5) * 16;
      if (side === 0) {
        bokehPos.push(spread, 2.2 + tier * 0.78, -7.8 - tier * 0.95);
      } else {
        const sx = side === 1 ? -1 : 1;
        bokehPos.push(sx * (7.2 + tier * 0.95), 2.2 + tier * 0.78, spread * 0.85);
      }
      const c = i % 5 === 0 ? new THREE.Color(0xfbbf24) : i % 3 === 0 ? new THREE.Color(0x38bdf8) : new THREE.Color(0xe2e8f0);
      bokehCol.push(c.r, c.g, c.b);
    }
    bokehGeo.setAttribute('position', new THREE.Float32BufferAttribute(bokehPos, 3));
    bokehGeo.setAttribute('color', new THREE.Float32BufferAttribute(bokehCol, 3));
    const bokehMat = new THREE.PointsMaterial({
      size: 0.14,
      vertexColors: true,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.group.add(new THREE.Points(bokehGeo, bokehMat));
  }

  private buildOverheadRig(): void {
    // Dark arena truss frame + bright overhead luminaire bars + subtle volumetric light cones
    const trussMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.8 });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfefce8 });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.032,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const rigY = 7.4;
    for (const z of [-2.4, 2.4]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.16, 0.16), trussMat);
      bar.position.set(0, rigY, z);
      this.group.add(bar);

      for (const x of [-2.4, 0, 2.4]) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.22), lampMat);
        lamp.position.set(x, rigY - 0.1, z);
        this.group.add(lamp);

        // Soft volumetric spotlight cone pointing toward the court center
        const cone = new THREE.Mesh(new THREE.ConeGeometry(2.3, 6.2, 16, 1, true), beamMat);
        cone.position.set(x * 0.65, rigY - 3.2, z * 0.65);
        cone.rotation.z = x * 0.08;
        cone.rotation.x = -z * 0.08;
        this.group.add(cone);
      }
    }
  }

  private buildUmpireDesk(): void {
    const deskGroup = new THREE.Group();
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45, metalness: 0.4 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.6 });
    const chairSeatMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 });

    // Umpire table
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.04, 1.15), darkMat);
    top.position.set(0, 0.76, 0);
    top.castShadow = true;
    deskGroup.add(top);

    const frontPanel = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.72, 1.08), accentMat);
    frontPanel.position.set(-0.24, 0.38, 0);
    frontPanel.castShadow = true;
    deskGroup.add(frontPanel);

    // Umpire chair behind desk
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), chairSeatMat);
    seat.position.set(0.42, 0.48, 0);
    deskGroup.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.48, 0.4), chairSeatMat);
    back.position.set(0.61, 0.74, 0);
    deskGroup.add(back);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.46, 10), accentMat);
    stem.position.set(0.42, 0.23, 0);
    deskGroup.add(stem);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 14), darkMat);
    base.position.set(0.42, 0.015, 0);
    deskGroup.add(base);

    // Miniature tabletop score flipboard (live-updated canvas texture!)
    this.flipCanvas = document.createElement('canvas');
    this.flipCanvas.width = 512;
    this.flipCanvas.height = 256;
    this.flipCtx = this.flipCanvas.getContext('2d')!;
    this.flipTexture = new THREE.CanvasTexture(this.flipCanvas);
    this.flipTexture.colorSpace = THREE.SRGBColorSpace;

    const flipGroup = new THREE.Group();
    flipGroup.position.set(-0.08, 0.92, 0.02);
    flipGroup.rotation.y = -0.62;

    const flipStand = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.12), darkMat);
    flipGroup.add(flipStand);

    const flipFaceMat = new THREE.MeshStandardMaterial({
      map: this.flipTexture,
      emissiveMap: this.flipTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.48,
      roughness: 0.32,
    });
    const flipFront = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.24), flipFaceMat);
    flipFront.position.set(0, 0, 0.064);
    flipGroup.add(flipFront);
    deskGroup.add(flipGroup);

    // Position umpire desk neatly at right sideline near the net
    deskGroup.position.set(2.85, 0, -0.35);
    this.group.add(deskGroup);

    this.updateScoreboard({
      nearPoints: 0,
      farPoints: 0,
      nearGames: 0,
      farGames: 0,
      nearCode: 'TPE',
      farCode: 'JPN',
    });
  }

  updateScoreboard(s: ArenaScoreDisplay): void {
    const key = `${s.nearCode}:${s.nearGames}:${s.nearPoints}-${s.farCode}:${s.farGames}:${s.farPoints}`;
    if (key === this.lastScoreKey) return;
    this.lastScoreKey = key;

    const ctx = this.flipCtx;
    const w = this.flipCanvas.width;
    const h = this.flipCanvas.height;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);

    // Border frame
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // Left (near / TPE) vs Right (far / opp)
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(16, 16, 228, 44);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(268, 16, 228, 44);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 28px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.nearCode, 130, 38);
    ctx.fillText(s.farCode, 382, 38);

    // Flip cards for points
    ctx.fillStyle = '#111827';
    ctx.fillRect(24, 72, 164, 162);
    ctx.fillRect(324, 72, 164, 162);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 108px "Inter", system-ui, sans-serif';
    ctx.fillText(String(s.nearPoints), 106, 158);
    ctx.fillText(String(s.farPoints), 406, 158);

    // Center small game counters
    ctx.fillStyle = '#fbbf24';
    ctx.font = '800 44px "Inter", system-ui, sans-serif';
    ctx.fillText(String(s.nearGames), 220, 130);
    ctx.fillText(String(s.farGames), 292, 130);
    ctx.fillStyle = '#64748b';
    ctx.font = '700 20px "Inter", system-ui, sans-serif';
    ctx.fillText('G', 256, 198);

    this.flipTexture.needsUpdate = true;
  }

  triggerNetShake(intensity = 1): void {
    this.netShake = Math.max(this.netShake, intensity);
  }

  update(dt: number): void {
    // Smoothly scroll perimeter LED sponsor boards
    for (let i = 0; i < this.ledTextures.length; i++) {
      this.ledTextures[i].offset.x = (this.ledTextures[i].offset.x + dt * (i === 0 ? 0.032 : -0.026)) % 1;
    }

    // Damped net mesh vibration when ball clips the cord/mesh
    if (this.netShake > 0.001) {
      this.netShake = Math.max(0, this.netShake - dt * 3.5);
      const t = performance.now() * 0.045;
      this.netMesh.position.z = Math.sin(t) * 0.016 * this.netShake;
    } else if (this.netMesh.position.z !== 0) {
      this.netMesh.position.z = 0;
    }
  }
}
