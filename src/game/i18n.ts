// ============================================================================
// INTERNATIONALIZATION (GERMAN DE / ENGLISH EN)
// ============================================================================

import {
  BLOCKS,
  ITEMS,
  RECIPES,
  type AudioCategory,
  type ItemCategory,
  type KeyAction,
  type Language,
  type QualityPresetName,
  type WeatherId,
} from './constants';

export interface UIStrings {
  // Language toggle
  langLabel: string;
  langDe: string;
  langEn: string;

  // Main Menu
  subtitle: string;
  heroTitle: string;
  heroDesc: string;
  modeLabel: string;
  modeSurvival: string;
  modeSurvivalDesc: string;
  modeCreative: string;
  modeCreativeDesc: string;
  seedLabel: string;
  seedPlaceholder: string;
  spawnLabel: string;
  spawnPlains: string;
  spawnPlainsDesc: string;
  spawnOcean: string;
  spawnOceanDesc: string;
  newWorld: string;
  continueWorld: string;
  savedOn: string;
  deleteSave: string;
  settings: string;
  controls: string;
  controlsShort: string;
  exportHtml: string;
  howToPlayTitle: string;
  howToPlay1: string;
  howToPlay2: string;
  howToPlay3: string;
  howToPlay4: string;
  howToPlay5: string;

  // HUD
  creativeMode: string;
  flying: string;
  inBoat: string;
  hudHide: string;
  hudShow: string;
  modeCreativeShort: string;
  modeSurvivalShort: string;
  armorLabel: string;
  cameraFirst: string;
  cameraThirdBack: string;
  cameraThirdFront: string;
  treasureCompassTitle: string;
  treasureDistance: string;
  treasureHere: string;
  treasureDigHint: string;

  // Context Hints & Toasts
  hintLookInteract: string;
  hintCraftingTable: string;
  hintFurnace: string;
  hintChest: string;
  hintStorageChest: string;
  hintDoubleChest: string;
  hintDoor: string;
  hintGate: string;
  hintShieldBlock: string;
  shieldBlockingLabel: string;
  storageChestTitle: string;
  storageChestSubtitle: string;
  doubleChestTitle: string;
  doubleChestSubtitle: string;
  hintBoatBoard: string;
  hintBoatWater: string;
  hintBucketScoop: string;
  hintBucketPlace: string;
  toastBoatExit: string;
  toastBoatWaterOnly: string;
  toastBoatNoSpace: string;
  toastToolBroken: string;
  toastArmorBroken: string;
  toastNoArrows: string;
  toastSaved: string;
  toastMapActivated: string;
  hintBed: string;
  hintTameWolf: string;
  hintWolfSit: string;
  hintFeedAnimal: string;
  sleepOverlayHint: string;
  toastBedSpawnSet: string;
  toastBedDaytime: string;
  toastBedMonstersNearby: string;
  toastBedMissing: string;
  toastBedSlept: string;
  toastBedNoSpace: string;
  toastWolfTamed: string;
  toastWolfSit: string;
  toastWolfFollow: string;
  toastWolfHealed: string;
  toastAnimalLove: string;
  toastAnimalBred: string;

  // Pause Modal
  pauseTitle: string;
  pauseSubtitle: string;
  resume: string;
  saveWorld: string;
  saveAndMenu: string;

  // Death Modal
  deathTitle: string;
  deathSubtitle: string;
  respawn: string;
  backToMenu: string;

  // Settings Modal
  settingsTitle: string;
  languageSetting: string;
  graphicsPreset: string;
  renderDistance: string;
  fovLabel: string;
  dayLengthLabel: string;
  exposureLabel: string;
  volumeLabel: string;
  weatherStagePrefix: string;
  eatingLabel: string;
  bowDrawLabel: string;
  arrowsLabel: string;
  postProcessing: string;
  cameraShake: string;
  close: string;

  // Controls Modal
  controlsTitle: string;
  ctrlMove: string;
  ctrlJump: string;
  ctrlSprint: string;
  ctrlSneak: string;
  ctrlMine: string;
  ctrlPlace: string;
  ctrlHotbar: string;
  ctrlInventory: string;
  ctrlPerspective: string;
  ctrlPause: string;
  ctrlBoatRow: string;
  ctrlCreativeFly: string;
  ctrlDebug: string;
  ctrlHud: string;
  ctrlScreenshot: string;

  // Inventory Modal
  inventoryTitle: string;
  crafting2x2: string;
  crafting3x3: string;
  armorEquipTitle: string;
  defensePoints: string;
  damageReductionShort: string;
  slotHelmet: string;
  slotChest: string;
  slotLegs: string;
  slotBoots: string;
  recipesTitle: string;
  recipesShortTitle: string;
  allFilter: string;
  recipeSearchPlaceholder: string;
  catalogSearchPlaceholder: string;
  craftableOnly: string;
  noRecipesFound: string;
  recipesDiscoveredLabel: string;
  noUnlockedRecipesTitle: string;
  noUnlockedRecipesHint: string;
  toastRecipeUnlockedSingle: string;
  toastRecipesUnlockedMulti: string;
  noCatalogItemsFound: string;
  patternPreviewTitle: string;
  shapelessRecipeLabel: string;
  quickCraftHint: string;
  clearCraftGrid: string;
  dragToRotate: string;
  backpackTitle: string;
  creativeCatalog: string;
  clickToTake: string;
  shiftClickArmor: string;
  outputLabel: string;
  recipeReqTable: string;
  hintTake: string;
  hintSplit: string;
  hintQuick: string;
  hintDrop: string;

  // Furnace Modal
  furnaceTitle: string;
  furnaceLit: string;
  furnaceIdle: string;
  furnaceInput: string;
  furnaceFuel: string;
  furnaceResult: string;
  furnaceGuide: string;
  furnaceValidFuels: string;

  // Chest Modal
  chestTitle: string;
  chestSubtitle: string;
  chestTakeAll: string;
  chestEmpty: string;

  // World Manager Modal
  worldsMenuButton: string;
  createWorldButton: string;
  worldsTitle: string;
  worldsEmptyTitle: string;
  worldsEmptyDesc: string;
  createWorldTitle: string;
  editWorldTitle: string;
  worldNameLabel: string;
  worldNamePlaceholder: string;
  worldSeedLabel: string;
  worldSeedPlaceholder: string;
  worldSeedRandomBtn: string;
  worldSeedPreviewLabel: string;
  worldSeedLockedHint: string;
  worldSeedCopyBtn: string;
  worldSeedCopiedToast: string;
  worldCloneSeedBtn: string;
  worldPlayBtn: string;
  worldEditBtn: string;
  worldDeleteBtn: string;
  worldExportJsonBtn: string;
  worldImportJsonBtn: string;
  worldDeleteConfirm: string;
  worldDeleteYes: string;
  worldCancelBtn: string;
  worldCreateSubmit: string;
  worldSaveChanges: string;
  worldValidationHint: string;
  worldThumbAlt: string;
  worldNoPreview: string;
  toastWorldCreated: string;
  toastWorldUpdated: string;
  toastWorldDeleted: string;
  toastWorldExported: string;
  toastWorldImported: string;

  // Keybindings & Audio Settings
  settingsTabGeneral: string;
  settingsTabAudio: string;
  settingsTabKeybindings: string;
  audioMixerHint: string;
  audioOpenMixerBtn: string;
  audioResetBtn: string;
  audioMuteChannel: string;
  audioUnmuteChannel: string;
  audioMasterDesc: string;
  audioCategoryLabels: Record<AudioCategory, string>;
  audioCategoryDescriptions: Record<AudioCategory, string>;
  keybindingsHint: string;
  keybindingsPressKey: string;
  keybindingsResetBtn: string;
  keybindingsSwappedPrefix: string;
  keybindingsReservedEsc: string;
  openKeybindingsBtn: string;
  keyActionLabels: Record<KeyAction, string>;

  // Chat & Permissions
  roleLabel: string;
  rolePlayer: string;
  rolePlayerDesc: string;
  roleAdmin: string;
  roleAdminDesc: string;
  roleAdminShort: string;
  rolePlayerShort: string;
  pauseRoleLabel: string;
  chatPlaceholder: string;
  chatSendBtn: string;
  chatHint: string;
  chatAdminTag: string;
  chatPlayerTag: string;
  chatAutocompleteHint: string;
  ctrlChat: string;
}

const DE_STRINGS: UIStrings = {
  langLabel: 'Sprache',
  langDe: 'Deutsch',
  langEn: 'English',

  subtitle: 'Voxel-Welt · Dynamisches Klima · 3D-Abenteuer',
  heroTitle: 'Eine lebendige Welt aus Licht, Wind & Tiefsee.',
  heroDesc:
    'Erkunde endlose Ebenen, Dünen und tiefe Ozeane mit versunkenen Ruinen. Finde Schatzkarten, bergen vergrabene Schätze und rüste deinen Charakter in der 3.-Person-Ansicht mit handgefertigten Rüstungen aus.',
  modeLabel: 'Spielmodus',
  modeSurvival: 'Survival',
  modeSurvivalDesc: 'Abbauen, Rüstung & Werkzeuge craften, Hunger & Sauerstoff im Blick behalten.',
  modeCreative: 'Kreativ',
  modeCreativeDesc: 'Alle Blöcke & Rüstungen verfügbar, Fliegen & sofortiger Abbau.',
  seedLabel: 'Welt-Seed (optional)',
  seedPlaceholder: 'Zufällig (z. B. 429183)',
  spawnLabel: 'Startpunkt',
  spawnPlains: 'Wiesen & See',
  spawnPlainsDesc: 'Wälder & Startsee',
  spawnOcean: 'Ozean-Küste',
  spawnOceanDesc: 'Sandstrand, Ozean & Ruinen',
  newWorld: 'Neue Welt starten',
  continueWorld: 'Welt fortsetzen',
  savedOn: 'Gespeichert:',
  deleteSave: 'Spielstand löschen',
  settings: 'Einstellungen',
  controls: 'Steuerung',
  controlsShort: 'F5 = 3D-Kamera · I/E = Inventar · F2 = Foto · H = HUD',
  exportHtml: 'Als HTML exportieren',
  howToPlayTitle: 'Abenteuer-Tipps',
  howToPlay1: 'Drücke F5, um zwischen 1.-Person, Rücken- und Frontansicht zu wechseln.',
  howToPlay2: 'Tauche im tiefen Ozean nach Meereslaternen: Versunkene Ruinen bergen Schatzkarten!',
  howToPlay3: 'Halte eine Schatzkarte in der Hand und buddle am Zielort tief im Sand nach der Schatztruhe.',
  howToPlay4: 'Fertige Laub-, Stock-, Leder- und Stein-Rüstung an der Werkbank für sichtbaren 3D-Schutz.',
  howToPlay5: 'Halte Fackel-Licht im Blick – Zombies werden nachts gefährlicher.',

  creativeMode: 'Kreativmodus',
  flying: 'Fliegen',
  inBoat: 'Im Boot (W/S/A/D · Leertaste = Aussteigen)',
  hudHide: 'HUD aus',
  hudShow: 'HUD ein',
  modeCreativeShort: 'Kreativ',
  modeSurvivalShort: 'Survival',
  armorLabel: 'Rüstung',
  cameraFirst: '1.-Person-Ansicht',
  cameraThirdBack: '3.-Person (Rücken)',
  cameraThirdFront: '3.-Person (Vorne)',
  treasureCompassTitle: 'Schatzkarte',
  treasureDistance: 'Entfernung',
  treasureHere: 'Hier graben!',
  treasureDigHint: '2–3 Blöcke tief unter Sand graben',

  hintLookInteract: 'Anvisieren & Handeln',
  hintCraftingTable: '[Rechtsklick] Werkbank (3×3) öffnen',
  hintFurnace: '[Rechtsklick] Ofen öffnen',
  hintChest: '[Rechtsklick] Schatztruhe öffnen',
  hintStorageChest: '[Rechtsklick] Lagertruhe öffnen',
  hintDoubleChest: '[Rechtsklick] Doppel-Lagertruhe öffnen',
  hintDoor: '[Rechtsklick] Holztür öffnen / schließen',
  hintGate: '[Rechtsklick] Zauntor öffnen / schließen',
  hintShieldBlock: '[Rechtsklick halten] Schild hochhalten',
  shieldBlockingLabel: 'Schild aktiv',
  storageChestTitle: 'Lagertruhe',
  storageChestSubtitle: 'Sichere Lagerung für deine Vorräte & Ausrüstung',
  doubleChestTitle: 'Doppel-Lagertruhe',
  doubleChestSubtitle: '54 Plätze vereinter Stauraum für deine Basis',
  hintBoatBoard: '[Rechtsklick] Ins Boot einsteigen',
  hintBoatWater: '[Rechtsklick aufs Wasser] Holzboot einsetzen',
  hintBucketScoop: '[Rechtsklick aufs Wasser] Wasser schöpfen',
  hintBucketPlace: '[Rechtsklick] Wasserquelle ausgießen',
  toastBoatExit: 'Aus dem Boot ausgestiegen.',
  toastBoatWaterOnly: 'Boote können nur auf Wasser platziert werden.',
  toastBoatNoSpace: 'Kein Platz zum Aussteigen neben dem Boot.',
  toastToolBroken: 'Werkzeug zerbrochen',
  toastArmorBroken: 'Rüstungsteil zerbrochen',
  toastNoArrows: 'Keine Pfeile im Inventar!',
  toastSaved: 'Welt gespeichert!',
  toastMapActivated: 'Schatzziel auf der Karte eingezeichnet!',
  hintBed: '[Rechtsklick] Im Bett schlafen & Spawnpunkt setzen',
  hintTameWolf: '[Rechtsklick mit Knochen] Wolf zähmen',
  hintWolfSit: '[Rechtsklick] Wolf sitzen / folgen lassen',
  hintFeedAnimal: '[Rechtsklick] Tier füttern (Zucht)',
  sleepOverlayHint: 'Du schläfst … (ESC zum Aufstehen)',
  toastBedSpawnSet: 'Respawnpunkt am Bett gesetzt!',
  toastBedDaytime: 'Respawnpunkt gesetzt! Schlafen ist nur nachts oder bei Gewitter möglich.',
  toastBedMonstersNearby: 'Du kannst jetzt nicht schlafen — Monster sind in der Nähe!',
  toastBedMissing: 'Dein Bett wurde zerstört oder blockiert — Respawn am Welt-Spawnpunkt.',
  toastBedSlept: 'Guten Morgen! Ein neuer Tag bricht an.',
  toastBedNoSpace: 'Nicht genug Platz für ein 2-Block-Bett.',
  toastWolfTamed: 'Wolf gezähmt! Er folgt dir und beschützt dich.',
  toastWolfSit: 'Dein Wolf wartet hier.',
  toastWolfFollow: 'Dein Wolf folgt dir wieder.',
  toastWolfHealed: 'Wolf gefüttert & geheilt!',
  toastAnimalLove: 'Tier ist paarungsbereit!',
  toastAnimalBred: 'Ein Jungtier wurde geboren!',

  pauseTitle: 'Spiel pausiert',
  pauseSubtitle: 'Drücke ESC oder Klicke zum Weiterspielen',
  resume: 'Fortsetzen',
  saveWorld: 'Welt speichern',
  saveAndMenu: 'Speichern & Hauptmenü',

  deathTitle: 'Du bist gestorben',
  deathSubtitle: 'Deine Lebenspunkte sind auf null gesunken.',
  respawn: 'Wiederbeleben',
  backToMenu: 'Zurück zum Hauptmenü',

  settingsTitle: 'Einstellungen',
  languageSetting: 'Sprache / Language',
  graphicsPreset: 'Grafik-Voreinstellung',
  renderDistance: 'Sichtweite (Chunks)',
  fovLabel: 'Sichtfeld (FOV)',
  dayLengthLabel: 'Tageslänge (Sekunden)',
  exposureLabel: 'Belichtung (Exposure)',
  volumeLabel: 'Gesamtlautstärke',
  weatherStagePrefix: 'Stufe',
  eatingLabel: 'Essen…',
  bowDrawLabel: 'Bogen spannen…',
  arrowsLabel: 'Pfeile',
  postProcessing: 'Post-Processing (Bloom, LUT, Strahlen)',
  cameraShake: 'Kamera-Wackeln & Schrittbewegung',
  close: 'Schließen',

  controlsTitle: 'Steuerung',
  ctrlMove: 'Bewegen',
  ctrlJump: 'Springen / Auftauchen',
  ctrlSprint: 'Sprinten',
  ctrlSneak: 'Schleichen (Kantenschutz) / Abtauchen',
  ctrlMine: 'Block abbauen / Angreifen',
  ctrlPlace: 'Block setzen / Interagieren / Essen / Bogen',
  ctrlHotbar: 'Hotbar-Slot wählen',
  ctrlInventory: 'Inventar & Crafting',
  ctrlPerspective: 'Kamera-Perspektive (1st / 3rd Person)',
  ctrlPause: 'Pause / Menü',
  ctrlBoatRow: 'Boot rudern / Aussteigen',
  ctrlCreativeFly: 'Fliegen umschalten / Höhe (Kreativ)',
  ctrlDebug: 'Debug-Overlay',
  ctrlHud: 'HUD ausblenden',
  ctrlScreenshot: 'Screenshot aufnehmen',

  inventoryTitle: 'Inventar & Herstellung',
  crafting2x2: 'Crafting (2×2)',
  crafting3x3: 'Werkbank (3×3)',
  armorEquipTitle: 'Charakter & Rüstung',
  defensePoints: 'Schutz',
  damageReductionShort: 'Dämpfung',
  slotHelmet: 'Helm',
  slotChest: 'Brust',
  slotLegs: 'Beine',
  slotBoots: 'Stiefel',
  recipesTitle: 'Rezepte (Klick = Sofort herstellen)',
  recipesShortTitle: 'Rezeptbuch',
  allFilter: 'Alle',
  recipeSearchPlaceholder: 'Rezept suchen…',
  catalogSearchPlaceholder: 'Item oder Block suchen…',
  craftableOnly: 'Herstellbar',
  noRecipesFound: 'Keine passenden Rezepte gefunden.',
  recipesDiscoveredLabel: 'Entdeckt',
  noUnlockedRecipesTitle: 'Noch keine Rezepte entdeckt',
  noUnlockedRecipesHint: 'Sammle Holz, Stein oder andere Materialien, um neue Rezepte dauerhaft freizuschalten.',
  toastRecipeUnlockedSingle: 'Neues Rezept freigeschaltet',
  toastRecipesUnlockedMulti: 'neue Rezepte freigeschaltet',
  noCatalogItemsFound: 'Keine passenden Items gefunden.',
  patternPreviewTitle: 'Muster im Feld',
  shapelessRecipeLabel: 'Beliebige Anordnung',
  quickCraftHint: 'Klick = Sofort herstellen',
  clearCraftGrid: 'Leeren',
  dragToRotate: 'Ziehen zum Drehen',
  backpackTitle: 'Rucksack',
  creativeCatalog: 'Kreativ-Katalog (Klick zum Aufnehmen)',
  clickToTake: 'Klicken zum Aufnehmen · Rechtsklick für Einzelstück',
  shiftClickArmor: 'Shift-Klick legt Rüstung an/ab',
  outputLabel: 'Ergebnis',
  recipeReqTable: 'Werkbank nötig',
  hintTake: 'Nehmen / Legen',
  hintSplit: 'Halbieren / 1×',
  hintQuick: 'Schnell-Transfer',
  hintDrop: 'Wegwerfen',

  furnaceTitle: 'Schmelz- & Bratofen',
  furnaceLit: 'Feuer brennt aktiv',
  furnaceIdle: 'Bereit — Erz, Fleisch & Brennstoff einlegen',
  furnaceInput: 'Zutat (Erz / Rohfleisch / Holz)',
  furnaceFuel: 'Brennstoff',
  furnaceResult: 'Fertig',
  furnaceGuide: 'Anleitung',
  furnaceValidFuels: 'Gültiger Brennstoff: Kohle (50s), Holzkohle (40s), Holz (15s), Bretter (12s), Stöcke (5s).',

  chestTitle: 'Schatztruhe',
  chestSubtitle: 'Entdecke verborgene Karten & wertvolle Vorräte',
  chestTakeAll: 'Alles nehmen',
  chestEmpty: 'Diese Truhe ist leer.',

  worldsMenuButton: 'Welten verwalten',
  createWorldButton: 'Neue Welt erstellen',
  worldsTitle: 'Deine Welten',
  worldsEmptyTitle: 'Noch keine Welten gespeichert',
  worldsEmptyDesc: 'Erstelle deine erste Welt mit eigenem Namen, Seed und Spielmodus.',
  createWorldTitle: 'Neue Welt erstellen',
  editWorldTitle: 'Welt bearbeiten',
  worldNameLabel: 'Weltname',
  worldNamePlaceholder: 'z. B. Meine Abenteuerwelt',
  worldSeedLabel: 'Seed',
  worldSeedPlaceholder: 'Zahl oder Wort (z. B. 429183 oder Dracheninsel)',
  worldSeedRandomBtn: 'Zufällig',
  worldSeedPreviewLabel: 'Numerischer Seed:',
  worldSeedLockedHint: 'Der Seed bestimmt das Gelände und bleibt für diese Welt fest gespeichert.',
  worldSeedCopyBtn: 'Kopieren',
  worldSeedCopiedToast: 'Seed in die Zwischenablage kopiert!',
  worldCloneSeedBtn: 'Neue Welt mit diesem Seed',
  worldPlayBtn: 'Spielen',
  worldEditBtn: 'Bearbeiten',
  worldDeleteBtn: 'Löschen',
  worldExportJsonBtn: 'JSON',
  worldImportJsonBtn: 'JSON importieren',
  worldDeleteConfirm: 'Diese Welt und ihr gesamter Fortschritt werden unwiderruflich gelöscht.',
  worldDeleteYes: 'Ja, löschen',
  worldCancelBtn: 'Abbrechen',
  worldCreateSubmit: 'Welt erstellen & starten',
  worldSaveChanges: 'Änderungen speichern',
  worldValidationHint: 'Bitte gib einen Weltnamen und einen Seed ein.',
  worldThumbAlt: 'Vorschau der Welt',
  worldNoPreview: 'Noch keine Vorschau',
  toastWorldCreated: 'Welt erstellt!',
  toastWorldUpdated: 'Welt aktualisiert!',
  toastWorldDeleted: 'Welt gelöscht',
  toastWorldExported: 'Welt als JSON exportiert!',
  toastWorldImported: 'Welt erfolgreich importiert!',

  settingsTabGeneral: 'Grafik & Welt',
  settingsTabAudio: 'Audio',
  settingsTabKeybindings: 'Tastenbelegung',
  audioMixerHint: 'Kanäle unabhängig voneinander regeln.',
  audioOpenMixerBtn: 'Alle Kanäle →',
  audioResetBtn: 'Standard wiederherstellen',
  audioMuteChannel: 'Stummschalten',
  audioUnmuteChannel: 'Stummschaltung aufheben',
  audioMasterDesc: 'Steuert die gesamte Spiellautstärke aller Kanäle.',
  audioCategoryLabels: {
    music: 'Musik',
    animals: 'Tiere & Wildtiere',
    hostiles: 'Monster & Gegner',
    ambience: 'Umgebung & Natur',
    weather: 'Wetter',
    blocks: 'Blöcke & Abbau',
    player: 'Spieler & Kampf',
    ui: 'Menüs & Oberfläche',
  },
  audioCategoryDescriptions: {
    music: 'Sanfte Klavier- & Ambient-Hintergrundmusik',
    animals: 'Nutztiere, Vögel, Delfine, Schildkröten, Grillen, Eulen & Frösche',
    hostiles: 'Zombies, Skelette & brennende Untote',
    ambience: 'Meeresrauschen, See, Waldlaub, Wiesenwind & Unterwasser',
    weather: 'Regen, Windböen, Hagel & Gewitterdonner',
    blocks: 'Abbauen, Zerbrechen & Platzieren von Blöcken',
    player: 'Schritte, Schwimmen, Essen, Bogen, Schaden & Werkzeuge',
    ui: 'Klicks, Crafting-Klänge & Truhen-Benachrichtigungen',
  },
  keybindingsHint: 'Klicke auf eine Taste und drücke die gewünschte neue Taste (ESC bricht ab).',
  keybindingsPressKey: 'Taste drücken…',
  keybindingsResetBtn: 'Standard wiederherstellen',
  keybindingsSwappedPrefix: 'Getauscht mit:',
  keybindingsReservedEsc: 'ESC bleibt für Pause/Abbruch reserviert.',
  openKeybindingsBtn: 'Tastenbelegung ändern',
  keyActionLabels: {
    moveForward: 'Vorwärts bewegen',
    moveBackward: 'Rückwärts bewegen',
    moveLeft: 'Nach links bewegen',
    moveRight: 'Nach rechts bewegen',
    jump: 'Springen / Auftauchen',
    sprint: 'Sprinten',
    sneak: 'Schleichen (Kantenschutz) / Abtauchen',
    inventory: 'Inventar & Crafting',
    dropItem: 'Gegenstand fallen lassen',
    openChat: 'Chat & Befehle öffnen',
    togglePerspective: 'Kamera-Perspektive wechseln',
    toggleMute: 'Audio stummschalten',
    toggleHud: 'HUD ein-/ausblenden',
    screenshot: 'Screenshot aufnehmen',
    toggleDebug: 'Debug-Overlay',
    cycleQuality: 'Grafik-Voreinstellung wechseln',
    toggleAiDebug: 'KI-Inspektor & Blackboard',
  },

  // Chat & Permissions
  roleLabel: 'Berechtigungen',
  rolePlayer: 'Spieler',
  rolePlayerDesc: 'Standard-Spieler ohne Admin-Befehle (/help und /seed verfügbar).',
  roleAdmin: 'Admin',
  roleAdminDesc: 'Alle Befehle freigeschaltet (/give, /gamemode, /time, /weather, /tp …).',
  roleAdminShort: 'Admin',
  rolePlayerShort: 'Spieler',
  pauseRoleLabel: 'Welt-Berechtigung',
  chatPlaceholder: 'Nachricht oder /befehl eingeben… (Tab = Vorschlag)',
  chatSendBtn: 'Senden',
  chatHint: 'Enter Senden · Tab Vorschlag · ↑↓ Verlauf · Esc Schließen',
  chatAdminTag: 'Admin',
  chatPlayerTag: 'Spieler',
  chatAutocompleteHint: 'Tab zum Übernehmen',
  ctrlChat: 'Chat öffnen (/ für Befehle)',
};

const EN_STRINGS: UIStrings = {
  langLabel: 'Language',
  langDe: 'Deutsch',
  langEn: 'English',

  subtitle: 'Voxel World · Dynamic Climate · 3D Adventure',
  heroTitle: 'A living world of light, wind & deep ocean.',
  heroDesc:
    'Explore sweeping plains, dunes, and deep oceans hiding sunken ruins. Uncover treasure maps, dig up buried chests, and equip handcrafted armor visible in 3rd-person view.',
  modeLabel: 'Game Mode',
  modeSurvival: 'Survival',
  modeSurvivalDesc: 'Gather resources, craft armor & tools, manage hunger & oxygen.',
  modeCreative: 'Creative',
  modeCreativeDesc: 'Unlimited blocks & armor, free flight & instant mining.',
  seedLabel: 'World Seed (optional)',
  seedPlaceholder: 'Random (e.g. 429183)',
  spawnLabel: 'Spawn Point',
  spawnPlains: 'Plains & Lake',
  spawnPlainsDesc: 'Forests & spawn cove',
  spawnOcean: 'Ocean Coast',
  spawnOceanDesc: 'Sandy shore, ocean & ruins',
  newWorld: 'Start New World',
  continueWorld: 'Continue World',
  savedOn: 'Saved:',
  deleteSave: 'Delete Save',
  settings: 'Settings',
  controls: 'Controls',
  controlsShort: 'F5 = 3D Camera · I/E = Inventory · F2 = Photo · H = HUD',
  exportHtml: 'Export as HTML',
  howToPlayTitle: 'Adventure Tips',
  howToPlay1: 'Press F5 to switch between 1st-person, 3rd-person back, and front camera.',
  howToPlay2: 'Dive near glowing sea lanterns in deep oceans to loot sunken treasure maps!',
  howToPlay3: 'Hold a Treasure Map and dig 2–3 blocks beneath the marked sand beach.',
  howToPlay4: 'Craft Leaf, Stick, Leather & Stone armor at the crafting table for real 3D protection.',
  howToPlay5: 'Watch out after dusk — zombies hunt more aggressively at night.',

  creativeMode: 'Creative Mode',
  flying: 'Flying',
  inBoat: 'In Boat (W/S/A/D · Space = Dismount)',
  hudHide: 'Hide HUD',
  hudShow: 'Show HUD',
  modeCreativeShort: 'Creative',
  modeSurvivalShort: 'Survival',
  armorLabel: 'Armor',
  cameraFirst: '1st-Person View',
  cameraThirdBack: '3rd-Person (Back)',
  cameraThirdFront: '3rd-Person (Front)',
  treasureCompassTitle: 'Treasure Map',
  treasureDistance: 'Distance',
  treasureHere: 'Dig right here!',
  treasureDigHint: 'Dig 2–3 blocks beneath the sand',

  hintLookInteract: 'Aim & Interact',
  hintCraftingTable: '[Right Click] Open Crafting Table (3×3)',
  hintFurnace: '[Right Click] Open Furnace',
  hintChest: '[Right Click] Open Treasure Chest',
  hintStorageChest: '[Right Click] Open Storage Chest',
  hintDoubleChest: '[Right Click] Open Double Chest',
  hintDoor: '[Right Click] Open / Close Wooden Door',
  hintGate: '[Right Click] Open / Close Fence Gate',
  hintShieldBlock: '[Hold Right Click] Raise Shield',
  shieldBlockingLabel: 'Blocking',
  storageChestTitle: 'Storage Chest',
  storageChestSubtitle: 'Store supplies, ores & gear safely in your base',
  doubleChestTitle: 'Double Storage Chest',
  doubleChestSubtitle: '54 combined slots for large base storage',
  hintBoatBoard: '[Right Click] Board Boat',
  hintBoatWater: '[Right Click Water] Place Wooden Boat',
  hintBucketScoop: '[Right Click Water] Scoop Water',
  hintBucketPlace: '[Right Click] Pour Water Source',
  toastBoatExit: 'Stepped out of the boat.',
  toastBoatWaterOnly: 'Boats can only be placed on water.',
  toastBoatNoSpace: 'No safe spot to exit next to the boat.',
  toastToolBroken: 'Tool broken',
  toastArmorBroken: 'Armor piece broken',
  toastNoArrows: 'No arrows in inventory!',
  toastSaved: 'World saved!',
  toastMapActivated: 'Treasure site charted on map!',
  hintBed: '[Right Click] Sleep in Bed & Set Respawn',
  hintTameWolf: '[Right Click with Bone] Tame Wolf',
  hintWolfSit: '[Right Click] Toggle Wolf Sit / Follow',
  hintFeedAnimal: '[Right Click] Feed Animal (Breeding)',
  sleepOverlayHint: 'Sleeping… (Press ESC to wake up)',
  toastBedSpawnSet: 'Respawn point set at bed!',
  toastBedDaytime: 'Respawn point set! You can only sleep at night or during thunderstorms.',
  toastBedMonstersNearby: 'You may not rest now — monsters are nearby!',
  toastBedMissing: 'Your bed is missing or obstructed — respawning at world spawn.',
  toastBedSlept: 'Good morning! A new day dawns.',
  toastBedNoSpace: 'Not enough room to place a 2-block bed.',
  toastWolfTamed: 'Wolf tamed! It will follow and protect you.',
  toastWolfSit: 'Your wolf is sitting.',
  toastWolfFollow: 'Your wolf is following you.',
  toastWolfHealed: 'Wolf fed & healed!',
  toastAnimalLove: 'Animal entered love mode!',
  toastAnimalBred: 'A baby animal was born!',

  pauseTitle: 'Game Paused',
  pauseSubtitle: 'Press ESC or click Resume to continue',
  resume: 'Resume',
  saveWorld: 'Save World',
  saveAndMenu: 'Save & Main Menu',

  deathTitle: 'You Died',
  deathSubtitle: 'Your health dropped to zero.',
  respawn: 'Respawn',
  backToMenu: 'Back to Main Menu',

  settingsTitle: 'Settings',
  languageSetting: 'Language / Sprache',
  graphicsPreset: 'Graphics Preset',
  renderDistance: 'Render Distance (Chunks)',
  fovLabel: 'Field of View (FOV)',
  dayLengthLabel: 'Day Length (Seconds)',
  exposureLabel: 'Exposure',
  volumeLabel: 'Master Volume',
  weatherStagePrefix: 'Lv.',
  eatingLabel: 'Eating…',
  bowDrawLabel: 'Drawing bow…',
  arrowsLabel: 'Arrows',
  postProcessing: 'Post-Processing (Bloom, LUT, Rays)',
  cameraShake: 'Camera Bob & Head Shake',
  close: 'Close',

  controlsTitle: 'Controls',
  ctrlMove: 'Move',
  ctrlJump: 'Jump / Swim Up',
  ctrlSprint: 'Sprint',
  ctrlSneak: 'Sneak (Edge Guard) / Dive Down',
  ctrlMine: 'Mine Block / Attack',
  ctrlPlace: 'Place Block / Interact / Eat / Bow',
  ctrlHotbar: 'Select Hotbar Slot',
  ctrlInventory: 'Inventory & Crafting',
  ctrlPerspective: 'Toggle Camera (1st / 3rd Person)',
  ctrlPause: 'Pause / Menu',
  ctrlBoatRow: 'Row Boat / Dismount',
  ctrlCreativeFly: 'Toggle Flight / Altitude (Creative)',
  ctrlDebug: 'Debug Overlay',
  ctrlHud: 'Toggle HUD',
  ctrlScreenshot: 'Take Screenshot',

  inventoryTitle: 'Inventory & Crafting',
  crafting2x2: 'Crafting (2×2)',
  crafting3x3: 'Crafting Table (3×3)',
  armorEquipTitle: 'Character & Equipment',
  defensePoints: 'Armor',
  damageReductionShort: 'Mitigation',
  slotHelmet: 'Helmet',
  slotChest: 'Chest',
  slotLegs: 'Legs',
  slotBoots: 'Boots',
  recipesTitle: 'Recipes (Click = Quick Craft)',
  recipesShortTitle: 'Recipe Book',
  allFilter: 'All',
  recipeSearchPlaceholder: 'Search recipes…',
  catalogSearchPlaceholder: 'Search items or blocks…',
  craftableOnly: 'Craftable',
  noRecipesFound: 'No matching recipes found.',
  recipesDiscoveredLabel: 'Discovered',
  noUnlockedRecipesTitle: 'No recipes discovered yet',
  noUnlockedRecipesHint: 'Gather wood, stone, or other materials to permanently unlock new recipes.',
  toastRecipeUnlockedSingle: 'New recipe unlocked',
  toastRecipesUnlockedMulti: 'new recipes unlocked',
  noCatalogItemsFound: 'No matching items found.',
  patternPreviewTitle: 'Grid Pattern',
  shapelessRecipeLabel: 'Shapeless recipe',
  quickCraftHint: 'Click = Quick Craft',
  clearCraftGrid: 'Clear',
  dragToRotate: 'Drag to rotate',
  backpackTitle: 'Backpack',
  creativeCatalog: 'Creative Catalog (Click to Grab)',
  clickToTake: 'Click to take · Right-click for one',
  shiftClickArmor: 'Shift-click equips/unequips armor',
  outputLabel: 'Output',
  recipeReqTable: 'Needs Table',
  hintTake: 'Take / Place',
  hintSplit: 'Split / Place 1',
  hintQuick: 'Quick Move',
  hintDrop: 'Drop',

  furnaceTitle: 'Smelting Furnace',
  furnaceLit: 'Fire burning actively',
  furnaceIdle: 'Ready — add raw food or wood & fuel',
  furnaceInput: 'Input (Raw Food / Wood)',
  furnaceFuel: 'Fuel',
  furnaceResult: 'Output',
  furnaceGuide: 'Guide',
  furnaceValidFuels: 'Valid fuels: Coal (50s), Charcoal (40s), Wood (15s), Planks (12s), Sticks (5s).',

  chestTitle: 'Treasure Chest',
  chestSubtitle: 'Collect discovered maps & valuable supplies',
  chestTakeAll: 'Take All',
  chestEmpty: 'This chest is empty.',

  worldsMenuButton: 'Manage Worlds',
  createWorldButton: 'Create New World',
  worldsTitle: 'Your Worlds',
  worldsEmptyTitle: 'No saved worlds yet',
  worldsEmptyDesc: 'Create your first world with a custom name, seed, and game mode.',
  createWorldTitle: 'Create New World',
  editWorldTitle: 'Edit World',
  worldNameLabel: 'World Name',
  worldNamePlaceholder: 'e.g. My Adventure World',
  worldSeedLabel: 'Seed',
  worldSeedPlaceholder: 'Number or word (e.g. 429183 or DragonIsle)',
  worldSeedRandomBtn: 'Random',
  worldSeedPreviewLabel: 'Numeric Seed:',
  worldSeedLockedHint: 'The seed defines terrain generation and stays fixed for this world.',
  worldSeedCopyBtn: 'Copy',
  worldSeedCopiedToast: 'Seed copied to clipboard!',
  worldCloneSeedBtn: 'New world with this seed',
  worldPlayBtn: 'Play',
  worldEditBtn: 'Edit',
  worldDeleteBtn: 'Delete',
  worldExportJsonBtn: 'JSON',
  worldImportJsonBtn: 'Import JSON',
  worldDeleteConfirm: 'This world and all of its progress will be permanently deleted.',
  worldDeleteYes: 'Yes, delete',
  worldCancelBtn: 'Cancel',
  worldCreateSubmit: 'Create & Play World',
  worldSaveChanges: 'Save Changes',
  worldValidationHint: 'Please enter both a world name and a seed.',
  worldThumbAlt: 'World preview',
  worldNoPreview: 'No preview yet',
  toastWorldCreated: 'World created!',
  toastWorldUpdated: 'World updated!',
  toastWorldDeleted: 'World deleted',
  toastWorldExported: 'World exported as JSON!',
  toastWorldImported: 'World imported successfully!',

  settingsTabGeneral: 'General & Video',
  settingsTabAudio: 'Audio',
  settingsTabKeybindings: 'Keybindings',
  audioMixerHint: 'Adjust each sound channel independently.',
  audioOpenMixerBtn: 'All Channels →',
  audioResetBtn: 'Reset to Defaults',
  audioMuteChannel: 'Mute',
  audioUnmuteChannel: 'Unmute',
  audioMasterDesc: 'Controls the overall output volume across all audio channels.',
  audioCategoryLabels: {
    music: 'Music',
    animals: 'Animals & Wildlife',
    hostiles: 'Hostile Creatures',
    ambience: 'Environment & Nature',
    weather: 'Weather',
    blocks: 'Blocks & Mining',
    player: 'Player & Combat',
    ui: 'UI & Menus',
  },
  audioCategoryDescriptions: {
    music: 'Gentle felt-piano & ambient background score',
    animals: 'Farm animals, birds, dolphins, turtles, crickets, owls & frogs',
    hostiles: 'Zombies, skeletons & burning undead',
    ambience: 'Ocean surf, lake lapping, forest canopy, breeze & underwater',
    weather: 'Rain, wind gusts, hail & rolling thunder',
    blocks: 'Mining, breaking & placing blocks',
    player: 'Footsteps, swimming, eating, bow, damage & tool breaks',
    ui: 'Button clicks, crafting chimes & loot pickups',
  },
  keybindingsHint: 'Click a key button, then press any new key (ESC cancels).',
  keybindingsPressKey: 'Press a key…',
  keybindingsResetBtn: 'Reset to Defaults',
  keybindingsSwappedPrefix: 'Swapped with:',
  keybindingsReservedEsc: 'ESC is reserved for Pause / Cancel.',
  openKeybindingsBtn: 'Customize Keybindings',
  keyActionLabels: {
    moveForward: 'Move Forward',
    moveBackward: 'Move Backward',
    moveLeft: 'Move Left',
    moveRight: 'Move Right',
    jump: 'Jump / Swim Up',
    sprint: 'Sprint',
    sneak: 'Sneak (Edge Guard) / Dive Down',
    inventory: 'Inventory & Crafting',
    dropItem: 'Drop Held Item',
    openChat: 'Open Chat & Commands',
    togglePerspective: 'Toggle Camera Perspective',
    toggleMute: 'Toggle Audio Mute',
    toggleHud: 'Toggle HUD',
    screenshot: 'Take Screenshot',
    toggleDebug: 'Debug Overlay',
    cycleQuality: 'Cycle Graphics Preset',
    toggleAiDebug: 'AI Inspector & Blackboard',
  },

  // Chat & Permissions
  roleLabel: 'Permissions',
  rolePlayer: 'Player',
  rolePlayerDesc: 'Standard player without admin commands (/help and /seed available).',
  roleAdmin: 'Admin',
  roleAdminDesc: 'Full command access (/give, /gamemode, /time, /weather, /tp …).',
  roleAdminShort: 'Admin',
  rolePlayerShort: 'Player',
  pauseRoleLabel: 'World Permission',
  chatPlaceholder: 'Type a message or /command… (Tab = Complete)',
  chatSendBtn: 'Send',
  chatHint: 'Enter Send · Tab Complete · ↑↓ History · Esc Close',
  chatAdminTag: 'Admin',
  chatPlayerTag: 'Player',
  chatAutocompleteHint: 'Tab to complete',
  ctrlChat: 'Open Chat (/ for commands)',
};

export function getUI(lang: Language): UIStrings {
  return lang === 'en' ? EN_STRINGS : DE_STRINGS;
}

const EN_CATEGORIES: Record<ItemCategory, string> = {
  block: 'Blocks',
  material: 'Materials',
  tool: 'Tools',
  armor: 'Armor',
  food: 'Food',
  vehicle: 'Boats',
};

const DE_CATEGORIES: Record<ItemCategory, string> = {
  block: 'Blöcke',
  material: 'Material',
  tool: 'Werkzeug',
  armor: 'Rüstung',
  food: 'Nahrung',
  vehicle: 'Boote',
};

export function getCategoryLabel(category: ItemCategory, lang: Language): string {
  return lang === 'en' ? EN_CATEGORIES[category] : DE_CATEGORIES[category];
}

const EN_WEATHER: Record<WeatherId, string> = {
  sunny: 'Sunny',
  partly_cloudy: 'Partly Cloudy',
  cloudy: 'Cloudy',
  rain: 'Rain',
  thunderstorm: 'Thunderstorm',
  snow: 'Snow',
  hail: 'Hail',
  windy: 'Windy',
};

const DE_WEATHER: Record<WeatherId, string> = {
  sunny: 'Sonne',
  partly_cloudy: 'Teilweise bewölkt',
  cloudy: 'Bewölkt',
  rain: 'Regen',
  thunderstorm: 'Gewitter',
  snow: 'Schnee',
  hail: 'Hagel',
  windy: 'Windig',
};

export function getWeatherLabel(id: WeatherId, lang: Language): string {
  return lang === 'en' ? EN_WEATHER[id] : DE_WEATHER[id];
}

const EN_BIOME: Record<string, string> = {
  Plains: 'Plains',
  Wiese: 'Plains',
  Übergangszone: 'Borderland',
  Wüste: 'Desert',
  Küste: 'Coast',
  Ozean: 'Ocean',
  Taiga: 'Taiga',
  Gebirge: 'Mountains',
  Birkenwald: 'Birch Forest',
  Sumpf: 'Swamp',
};

export function getBiomeLabel(deName: string, lang: Language): string {
  if (lang === 'en') return EN_BIOME[deName] ?? deName;
  return deName;
}

const CAVE_TYPE_LABELS: Record<string, { de: string; en: string }> = {
  tunnel: { de: '3D-Höhlen-Tunnel', en: '3D Cave Tunnel' },
  grotto: { de: 'Steingrotte', en: 'Stone Grotto' },
  ravine: { de: 'Tiefe Erdschlucht', en: 'Deep Ravine' },
  dripstone_hall: { de: 'Tropfstein-Kathedrale', en: 'Dripstone Cathedral' },
  lush_oasis: { de: 'Üppige Oasen-Höhle', en: 'Lush Oasis Cave' },
  coral_grotto: { de: 'Leuchtende Korallen-Grotte', en: 'Glowing Coral Grotto' },
  sandstone_catacomb: { de: 'Sandstein-Höhle', en: 'Sandstone Catacomb' },
  abandoned_mine: { de: 'Verlassener Minenschacht', en: 'Abandoned Mineshaft' },
};

export function getCaveTypeLabel(caveType: string, lang: Language): string | null {
  const entry = CAVE_TYPE_LABELS[caveType];
  if (!entry) return null;
  return lang === 'en' ? entry.en : entry.de;
}

const EN_QUALITY: Record<QualityPresetName, string> = {
  Niedrig: 'Low',
  Mittel: 'Medium',
  Hoch: 'High',
  Ultra: 'Ultra',
};

export function getQualityLabel(preset: QualityPresetName, lang: Language): string {
  return lang === 'en' ? EN_QUALITY[preset] : preset;
}

const EN_ITEMS: Record<string, { name: string; description: string }> = {
  grass_block: { name: 'Grass Block', description: 'Fertile turf over rich soil.' },
  dirt: { name: 'Dirt', description: 'Soft woodland earth with fine roots.' },
  sand: { name: 'Sand', description: 'Fine quartz dune sand; falls when unsupported.' },
  stone: { name: 'Stone', description: 'Dense granite rock. Requires a pickaxe.' },
  wood: { name: 'Wood Log', description: 'Rough timber log with bark and growth rings.' },
  leaves: { name: 'Leaves', description: 'Dense forest foliage used for leaf armor & shade.' },
  tall_grass: { name: 'Tall Grass', description: 'Wind-swept meadow grass tuft.' },
  rose: { name: 'Rose', description: 'Wild crimson rose with thorny stem.' },
  dandelion: { name: 'Dandelion', description: 'Sunny golden meadow bloom with jagged leaves.' },
  cornflower: { name: 'Cornflower', description: 'Vibrant cobalt-blue fringed meadow flower.' },
  tulip_orange: { name: 'Orange Tulip', description: 'Warm tangerine-coral cupped tulip blossom.' },
  daisy: { name: 'Oxeye Daisy', description: 'Crisp white petals surrounding a golden center.' },
  lavender: { name: 'Wild Lavender', description: 'Fragrant violet-purple spikes of sunlit slopes.' },
  bluebell: { name: 'Bluebell', description: 'Arching woodland stem with nodding bell blossoms.' },
  gravel: { name: 'Gravel', description: 'Rounded pebbles in sand; falls when unsupported.' },
  cactus: { name: 'Cactus', description: 'Spiny desert cactus. Pricks on contact; grows only on sand.' },
  snow_layer: { name: 'Snow Layer', description: 'Stackable powder snow (1-8 heights); accumulates naturally in snowstorms.' },
  planks: { name: 'Wood Planks', description: 'Sawn oak planks for building & crafting.' },
  sticks: { name: 'Sticks', description: 'Sturdy wooden handles & armor slats.' },
  crafting_table: { name: 'Crafting Table', description: '3×3 workbench for tools, boats & armor (Right Click).' },
  furnace: { name: 'Furnace', description: 'Stone oven for cooking fish, meat & charcoal (Right Click).' },
  charcoal: { name: 'Charcoal', description: 'Long-burning furnace fuel from charred logs (40s); can craft torches.' },
  coal_ore: { name: 'Coal Ore', description: 'Dark coal seams embedded in granite. Mine with a pickaxe for coal.' },
  coal: { name: 'Coal', description: 'Rich mineral coal mined from Coal Ore (burns 50s in furnace; crafts torches).' },
  iron_ore: { name: 'Iron Ore', description: 'Rare metallic ore deep underground. Mine with a Stone or Iron Pickaxe; smelt in a furnace.' },
  iron_ingot: { name: 'Iron Ingot', description: 'Smelted forged iron bar used for iron tools, armor, and buckets.' },
  torch: { name: 'Torch', description: 'Warm flickering light source for nights & caves. Placeable on floors or walls.' },
  wooden_pickaxe: { name: 'Wooden Pickaxe', description: 'Starter oak pickaxe allowing stone mining.' },
  wooden_axe: { name: 'Wooden Axe', description: 'Light wooden axe for felling trees faster.' },
  wooden_shovel: { name: 'Wooden Shovel', description: 'Oak shovel speeding up dirt, sand & gravel.' },
  wooden_sword: { name: 'Wooden Sword', description: 'Carved training blade for early defense.' },
  pickaxe: { name: 'Stone Pickaxe', description: 'Efficient granite pickaxe for rock & iron ore excavation.' },
  axe: { name: 'Stone Axe', description: 'Heavy stone axe that chops timber swiftly.' },
  shovel: { name: 'Stone Shovel', description: 'Sharpened shovel for digging sand & buried chests.' },
  sword: { name: 'Stone Sword', description: 'Honed stone blade dealing heavy damage to zombies & skeletons.' },
  iron_pickaxe: { name: 'Iron Pickaxe', description: 'Forged iron pickaxe with high durability and rapid stone & ore mining.' },
  iron_axe: { name: 'Iron Axe', description: 'Keen forged iron axe for swift timber chopping and strong blows.' },
  iron_shovel: { name: 'Iron Shovel', description: 'Sturdy iron shovel for fast dirt, sand, gravel & snow excavation.' },
  iron_sword: { name: 'Iron Sword', description: 'Balanced forged steel blade dealing devastating damage to hostiles.' },
  bucket: { name: 'Bucket', description: 'Forged iron bucket. Right-click a water source to scoop water.' },
  water_bucket: { name: 'Water Bucket', description: 'Iron bucket filled with water. Right-click to pour a flowing water source.' },
  bow: { name: 'Bow', description: 'Handcrafted hunting bow. Hold Right Click to draw, release to shoot (uses arrows).' },
  flint: { name: 'Flint', description: 'Sharp chipped flint from mining gravel. Essential for arrow tips.' },
  arrow: { name: 'Arrow', description: 'Fletched flint-tipped arrow used as ammunition for the bow.' },
  raw_pork: { name: 'Raw Porkchop', description: 'Uncooked pork (+3 Hunger on Right Click).' },
  raw_beef: { name: 'Raw Beef', description: 'Fresh beef cut (+3 Hunger on Right Click).' },
  raw_mutton: { name: 'Raw Mutton', description: 'Raw mutton (+3 Hunger on Right Click).' },
  raw_chicken: { name: 'Raw Chicken', description: 'Uncooked poultry (+3 Hunger; cook in furnace).' },
  cooked_pork: { name: 'Cooked Porkchop', description: 'Crispy roasted pork (+8 Hunger & healing).' },
  cooked_beef: { name: 'Cooked Steak', description: 'Seared juicy steak (+8 Hunger & healing).' },
  cooked_mutton: { name: 'Cooked Mutton', description: 'Savory roasted lamb (+7 Hunger).' },
  cooked_chicken: { name: 'Cooked Chicken', description: 'Golden grilled chicken (+7 Hunger).' },
  leather: { name: 'Leather', description: 'Supple tanned hide for crafting Leather Armor.' },
  wool: { name: 'Wool', description: 'Soft sheared fleece.' },
  feather: { name: 'Feather', description: 'Light plumage from a chicken.' },
  egg: { name: 'Egg', description: 'Fresh egg (+2 Hunger).' },
  seagrass: { name: 'Seagrass', description: 'Swaying green aquatic plant from the seabed.' },
  coral_red: { name: 'Fire Coral', description: 'Crimson branching reef coral.' },
  coral_blue: { name: 'Tube Coral', description: 'Azure tubular ocean coral.' },
  coral_gold: { name: 'Staghorn Coral', description: 'Golden fan coral from clear reefs.' },
  raw_cod: { name: 'Raw Cod', description: 'Freshly caught cod (+2 Hunger; cook in furnace).' },
  cooked_cod: { name: 'Cooked Cod', description: 'Tender grilled cod fillet (+6 Hunger & healing).' },
  raw_salmon: { name: 'Raw Salmon', description: 'Wild ocean salmon (+2 Hunger; cook in furnace).' },
  cooked_salmon: { name: 'Cooked Salmon', description: 'Roasted salmon steak (+7 Hunger & healing).' },
  clownfish: { name: 'Clownfish', description: 'Colorful reef fish (+2 Hunger).' },
  pufferfish: { name: 'Pufferfish', description: 'Spiny pufferfish (+1 Hunger).' },
  boat: { name: 'Wooden Boat', description: 'Oak rowboat. Right-click water to launch.' },
  ruin_brick: { name: 'Ruin Stone', description: 'Mossy carved masonry from sunken ocean ruins.' },
  ruin_lantern: { name: 'Sea Lantern', description: 'Glowing deep-sea crystal block from sunken ruins.' },
  treasure_chest: { name: 'Treasure Chest', description: 'Iron-banded oak chest holding maps & loot (Right Click).' },
  treasure_map: { name: 'Treasure Map', description: 'Weathered chart; hold in hand to track a buried coastal chest.' },
  ocean_gem: { name: 'Ocean Gem', description: 'Rare aquamarine relic recovered from hidden treasure.' },
  golden_apple: { name: 'Golden Apple', description: 'Prized treasure fruit: restores full hunger (+10) & heals +10 HP.' },

  // Armor
  leaf_helmet: { name: 'Leaf Helmet', description: 'Woven foliage hood with vine band (+1 Armor).' },
  leaf_chestplate: { name: 'Leaf Chestplate', description: 'Layered forest-leaf tunic for scouts (+2 Armor).' },
  leaf_leggings: { name: 'Leaf Leggings', description: 'Moss-bound leaf greaves (+1 Armor).' },
  leaf_boots: { name: 'Leaf Boots', description: 'Cushioned moss and leaf boots (+1 Armor).' },

  stick_helmet: { name: 'Stick Helmet', description: 'Laced hardwood slat helmet (+1 Armor).' },
  stick_chestplate: { name: 'Stick Chestplate', description: 'Tightly bound wooden splint cuirass (+3 Armor).' },
  stick_leggings: { name: 'Stick Leggings', description: 'Linked timber leg guards (+2 Armor).' },
  stick_boots: { name: 'Stick Boots', description: 'Reinforced wooden-soled boots (+1 Armor).' },

  leather_helmet: { name: 'Leather Helmet', description: 'Stitched adventurer cap of tanned hide (+2 Armor).' },
  leather_chestplate: { name: 'Leather Chestplate', description: 'Brass-buckled leather jerkin with pauldrons (+4 Armor).' },
  leather_leggings: { name: 'Leather Leggings', description: 'Double-stitched leather trousers (+3 Armor).' },
  leather_boots: { name: 'Leather Boots', description: 'Cuffed all-weather explorer boots (+1 Armor).' },

  stone_helmet: { name: 'Stone Helmet', description: 'Chiseled granite visored helm (+3 Armor).' },
  stone_chestplate: { name: 'Stone Chestplate', description: 'Heavy carved granite breastplate with shoulder plates (+5 Armor).' },
  stone_leggings: { name: 'Stone Leggings', description: 'Solid stone leg armor (+4 Armor).' },
  stone_boots: { name: 'Stone Boots', description: 'Heavy armored granite sabatons (+2 Armor).' },

  iron_helmet: { name: 'Iron Helmet', description: 'Forged tempered-iron plate helm (+3 Armor).' },
  iron_chestplate: { name: 'Iron Chestplate', description: 'Polished forged steel cuirass for maximum protection (+6 Armor).' },
  iron_leggings: { name: 'Iron Leggings', description: 'Articulated iron greaves for reliable defense (+5 Armor).' },
  iron_boots: { name: 'Iron Boots', description: 'Reinforced forged iron sabatons (+4 Armor).' },

  // Gold & Diamond Ores, Gems, Tools, Armor
  gold_ore: { name: 'Gold Ore', description: 'Glistening gold veins deep in caves. Mine with an Iron Pickaxe and smelt in a furnace.' },
  gold_ingot: { name: 'Gold Ingot', description: 'Pure smelted gold bar for ultra-fast gold tools and ornate gold armor.' },
  diamond_ore: { name: 'Diamond Ore', description: 'Ultra-rare crystalline diamond seams deep near bedrock. Mine with an Iron Pickaxe.' },
  diamond: { name: 'Diamond', description: 'Flawless crystalline gem for top-tier tools, weapons, and armor.' },
  gold_pickaxe: { name: 'Gold Pickaxe', description: 'Blazing-fast golden pickaxe with moderate durability.' },
  gold_axe: { name: 'Gold Axe', description: 'Swift golden axe for rapid timber chopping.' },
  gold_shovel: { name: 'Gold Shovel', description: 'Feather-fast golden shovel for dirt, sand & gravel.' },
  gold_sword: { name: 'Gold Sword', description: 'Ornate golden blade with swift strikes.' },
  diamond_pickaxe: { name: 'Diamond Pickaxe', description: 'Masterwork diamond pickaxe built for deep caving and maximal durability.' },
  diamond_axe: { name: 'Diamond Axe', description: 'Crystal-edged battle and felling axe with immense durability.' },
  diamond_shovel: { name: 'Diamond Shovel', description: 'Top-tier diamond shovel for rapid excavation.' },
  diamond_sword: { name: 'Diamond Sword', description: 'Legendary crystal blade delivering maximum melee damage.' },
  gold_helmet: { name: 'Gold Helmet', description: 'Polished royal gold helm with crested ridge (+3 Armor).' },
  gold_chestplate: { name: 'Gold Chestplate', description: 'Ornate golden cuirass (+5 Armor).' },
  gold_leggings: { name: 'Gold Leggings', description: 'Articulated golden greaves (+5 Armor).' },
  gold_boots: { name: 'Gold Boots', description: 'Shining golden sabatons (+3 Armor).' },
  diamond_helmet: { name: 'Diamond Helmet', description: 'Crystalline knight helm with unrivaled durability (+4 Armor).' },
  diamond_chestplate: { name: 'Diamond Chestplate', description: 'Unbreakable diamond cuirass for maximum defense (+7 Armor).' },
  diamond_leggings: { name: 'Diamond Leggings', description: 'Masterwork crystalline leg armor (+5 Armor).' },
  diamond_boots: { name: 'Diamond Boots', description: 'Crystalline war boots (+4 Armor).' },

  // Shield, Storage Chest & Building Blocks
  shield: { name: 'Shield', description: 'Iron-rimmed oak shield. Hold Right Click to block frontal arrows and melee hits.' },
  storage_chest: { name: 'Storage Chest', description: 'Craftable 27-slot wooden chest for your base (Right Click).' },
  cobblestone: { name: 'Cobblestone', description: 'Rustic rough-hewn stone masonry; smelts back into smooth stone.' },
  stone_bricks: { name: 'Stone Bricks', description: 'Dressed ashlar stone brickwork for castles and halls.' },
  glass: { name: 'Glass', description: 'Clear window glass smelted from sand.' },
  wooden_door: { name: 'Wooden Door', description: 'Two-block-tall oak door with upper window; Right Click to open or close.' },
  wooden_fence: { name: 'Wooden Fence', description: 'Auto-connecting timber fence too tall to jump over.' },
  fence_gate: { name: 'Fence Gate', description: 'Hinged wooden gate for fences; Right Click to open or close.' },
  ladder: { name: 'Ladder', description: 'Wall-mounted wooden ladder for safe climbing without fall damage.' },
  wooden_stairs: { name: 'Wooden Stairs', description: 'Oak staircase allowing smooth step-up walking without jumping.' },
  stone_stairs: { name: 'Stone Stairs', description: 'Solid stone stairs for fortresses and cave shafts.' },
  wooden_slab: { name: 'Wooden Slab', description: 'Half-height oak slab; stack two to form a full block.' },
  stone_slab: { name: 'Stone Slab', description: 'Half-height stone brick slab for paths and terraces.' },
  stalactite: { name: 'Dripstone Stalactite', description: 'Tapered limestone dripstone formed inside deep 3D caves.' },
  spruce_wood: { name: 'Spruce Log', description: 'Dark resinous conifer timber from snowy taiga forests.' },
  spruce_leaves: { name: 'Spruce Needles', description: 'Dense evergreen pine needles dusted with highland frost.' },
  spruce_planks: { name: 'Spruce Planks', description: 'Warm dark-sawn spruce timber planks; usable in any plank recipe.' },
  birch_wood: { name: 'Birch Log', description: 'Pale silver-white bark striped with dark woodland bands.' },
  birch_leaves: { name: 'Birch Leaves', description: 'Bright spring-green birch canopy leaves.' },
  birch_planks: { name: 'Birch Planks', description: 'Light golden birch planks; usable in any plank recipe.' },
  swamp_mud: { name: 'Swamp Mud', description: 'Rich dark marsh peat from murky swamp banks.' },
  lily_pad: { name: 'Lily Pad', description: 'Floating marsh leaf that lets you walk across swamp waters.' },
  vine: { name: 'Swamp Vines', description: 'Hanging tangled creepers growing from damp swamp canopies.' },
  bed: { name: 'Bed', description: '2-block timber bed. Right-click to set your respawn point and skip nights or storms.' },
  string: { name: 'String', description: 'Tough spun silk dropped by spiders; essential for crafting bows.' },
  bone: { name: 'Bone', description: 'Bleached skeleton bone. Right-click wild wolves to tame a loyal companion.' },
  gunpowder: { name: 'Gunpowder', description: 'Volatile black powder dropped by defeated creepers.' },
};

export function getItemName(itemId: string, lang: Language): string {
  if (lang === 'en' && EN_ITEMS[itemId]) return EN_ITEMS[itemId].name;
  return ITEMS[itemId]?.name ?? itemId;
}

export function getItemDescription(itemId: string, lang: Language): string {
  if (lang === 'en' && EN_ITEMS[itemId]) return EN_ITEMS[itemId].description;
  return ITEMS[itemId]?.description ?? '';
}

export function getBlockName(blockId: number, lang: Language): string {
  const def = BLOCKS[blockId];
  if (!def) return '';
  if (lang === 'en' && EN_ITEMS[def.key]) return EN_ITEMS[def.key].name;
  return def.name;
}

export function getRecipeName(recipeId: string, lang: Language): string {
  const recipe = RECIPES.find((r) => r.id === recipeId);
  if (!recipe) return recipeId;
  const outName = getItemName(recipe.output.itemId, lang);
  return recipe.output.count > 1 ? `${recipe.output.count}× ${outName}` : outName;
}

export function formatRecipesUnlockedToast(recipeIds: readonly string[], lang: Language): string | null {
  if (!recipeIds || recipeIds.length === 0) return null;
  const ui = getUI(lang);
  if (recipeIds.length === 1) {
    return `${ui.toastRecipeUnlockedSingle}: ${getRecipeName(recipeIds[0], lang)}`;
  }
  const first = getRecipeName(recipeIds[0], lang);
  const second = getRecipeName(recipeIds[1], lang);
  const preview = recipeIds.length > 2 ? `${first}, ${second} …` : `${first}, ${second}`;
  return `+${recipeIds.length} ${ui.toastRecipesUnlockedMulti}: ${preview}`;
}
