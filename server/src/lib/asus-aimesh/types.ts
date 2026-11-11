/**
 * asus-aimesh — Type definitions for ASUS AiMesh router API.
 *
 * These types represent the raw data returned by the ASUS router's
 * app API (appGet.cgi) and the processed/normalized structures.
 */

// ============================================================
// Raw ASUS API response types (as returned by the router)
// ============================================================

/** A mesh node from get_cfg_clientlist() */
export interface AsusNodeRaw {
  alias: string;
  model_name: string;
  ui_model_name: string;
  icon_model_name: string;
  product_id: string;
  fwver: string;
  newfwver: string;
  ip: string;
  mac: string;
  online: string;
  /** Radio BSSIDs */
  ap2g: string;
  ap5g: string;
  ap5g1: string;
  ap6g: string;
  ap6g1: string;
  apdwb: string;
  /** Parent AP BSSIDs (backhaul) */
  pap2g: string;
  pap5g: string;
  pap6g: string;
  /** Backhaul RSSI */
  rssi2g: string;
  rssi5g: string;
  rssi6g: string;
  /** Backhaul SSIDs */
  pap2g_ssid: string;
  pap5g_ssid: string;
  pap6g_ssid: string;
  /** Station interfaces */
  sta2g: string;
  sta5g: string;
  sta6g: string;
  /** SSIDs */
  ap2g_ssid: string;
  ap5g_ssid: string;
  ap5g1_ssid: string;
  ap6g_ssid: string;
  /** Topology level and backhaul path type */
  level: string;
  re_path: string;
  band_num: string;
  tcode: string;
  /** Wired MACs and port info */
  wired_mac: string[];
  wired_port: Record<string, unknown>;
  /** Node configuration */
  config: AsusNodeConfig;
  capability: Record<string, unknown>;
  misc_info: Record<string, string>;
  [key: string]: unknown;
}

export interface AsusNodeConfig {
  wireless?: Record<string, string>;
  misc?: { cfg_alias?: string };
  /** LED brightness on a mesh node. `bc_ledLv` is a level: 0=off, 3=full. */
  central_led?: { bc_ledLv?: string };
  /**
   * Per-node preferred backhaul. The wire format prefixes the BSSID with '<'
   * (tagged-list separator). Per-band variants: amas_wlc0_target_bssid (2.4G),
   * amas_wlc1_target_bssid (5G), amas_wlc2_target_bssid (5G-1).
   */
  prefer_ap?: {
    amas_wlc_target_bssid?: string;
    amas_wlc0_target_bssid?: string;
    amas_wlc1_target_bssid?: string;
    amas_wlc2_target_bssid?: string;
  };
}

/** A client from get_clientlist() */
export interface AsusClientRaw {
  mac: string;
  name: string;
  nickName: string;
  ip: string;
  vendor: string;
  isWL: string;
  isOnline: string;
  rssi: string;
  curTx: string;
  curRx: string;
  wlConnectTime: string;
  amesh_papMac: string;
  amesh_isReClient: string;
  ipMethod: string;
  amesh_bind_mac?: string;
  [key: string]: unknown;
}

/** Per-client entry in get_allclientlist() topology data */
export interface AsusTopoClientEntry {
  ip: string;
  rssi: string;
}

/** Full topology: node_mac → band → client_mac → entry */
export type AsusTopologyData = Record<string, Record<string, Record<string, AsusTopoClientEntry>>>;

// ============================================================
// Processed / normalized types
// ============================================================

export type BackhaulType = 'wired' | 'wireless' | 'unknown';
export type ConnectionQuality = 'good' | 'ok' | 'weak' | 'poor';
export type WirelessBand = '2G' | '5G' | '5G1' | '6G' | '6G1';

export interface MeshNode {
  mac: string;
  alias: string;
  model: string;
  modelId: string;
  productId: string;
  firmware: string;
  newFirmware?: string;
  ip: string;
  online: boolean;
  isMainNode: boolean;
  radios: MeshRadio[];
  backhaulType: BackhaulType;
  backhaulBand?: WirelessBand;
  backhaulRssi?: number;
  backhaulSsid?: string;
  linkRate?: string;
  connectionQuality?: ConnectionQuality;
  parentMac?: string;
  parentName?: string;
  children: string[];
  level: number;
  bandCount: number;
  wiredMacs: string[];
  config: NodeConfig;
}

export interface MeshRadio {
  band: WirelessBand;
  mac: string;
  ssid: string;
  clientCount: number;
  clients: string[];
}

export interface NodeConfig {
  ledEnabled: boolean;
  backhaulPriority: 'auto' | 'ethernet' | 'wireless';
  preferredUplink: string;
  radioEnabled: Record<string, boolean>;
}

export interface MeshClient {
  mac: string;
  name: string;
  ip: string;
  vendor: string;
  isWireless: boolean;
  isOnline: boolean;
  band?: WirelessBand;
  signal?: number;
  txRate?: number;
  rxRate?: number;
  connectTime?: string;
  connectedTo: string;
  connectedToName: string;
  boundToMac?: string;
  boundToName?: string;
}

export interface MeshTopology {
  nodes: MeshNode[];
  clients: MeshClient[];
  ssid: string;
}

export interface AsusConnectionConfig {
  host: string;
  port: number;
  proto: 'https' | 'http';
  username: string;
  password: string;
}

// ============================================================
// Node stats types
// ============================================================

export interface NodeTemperature {
  cpu?: number;
  '2G'?: number;
  '5G'?: number;
  '5G2'?: number;
  '6G'?: number;
}

export interface NodeSystemStats {
  cpu: { total: number; used: number };
  memory: { total: number; free: number; used: number };
  loadAvg: number[];
}

export type PortSpeed = '10M' | '100M' | '1G' | '2.5G' | '5G' | '10G' | 'down' | 'unknown';

export interface PortInfo {
  type: 'lan' | 'wan' | 'usb' | 'sfp';
  id: number;
  state: boolean;
  speed: PortSpeed;
  /** Max port capability (e.g. 2.5G port vs 1G port) */
  maxSpeed?: PortSpeed;
}

export interface NodeStats {
  mac: string;
  temperature?: NodeTemperature;
  system?: NodeSystemStats;
  ports?: PortInfo[];
}

// ============================================================
// WiFi / Guest / Radio configuration types
// ============================================================

export interface WifiBandConfig {
  bandIndex: number;      // 0, 1, 2, 3
  band: string;           // '2G', '5G', '5G2', '6G'
  ssid: string;
  password: string;
  authMode: string;       // 'psk2', 'psk2sae', 'sae', 'open'
  crypto: string;         // 'aes', 'tkip+aes'
  hidden: boolean;
  mfp: string;            // '0'=disabled, '1'=capable, '2'=required
  enabled: boolean;
}

export interface GuestNetworkConfig {
  bandIndex: number;
  band: string;
  guestId: number;        // 1, 2, or 3
  enabled: boolean;
  ssid: string;
  password: string;
  authMode: string;
  isolation: boolean;
  lanAccess: boolean;
  bwLimitEnabled: boolean;
  bwLimitDown: number;    // Kbps
  bwLimitUp: number;      // Kbps
  expire: number;         // seconds, 0 = never
  maxClients: number;
  hidden: boolean;
}

export interface RadioBandConfig {
  bandIndex: number;
  band: string;
  enabled: boolean;
  channel: number;        // 0 = auto
  bandwidth: string;      // '0'=20, '1'=40, '2'=80, '3'=160
  countryCode: string;
}

export interface OnboardingNode {
  mac: string;
  model: string;
  ip?: string;
  fwVer?: string;
  signal?: number;
}

// ============================================================
// System / Administration
// ============================================================

export interface SystemConfig {
  /** IANA-ish ASUS timezone string, e.g. 'UTC-2DST' for Israel. */
  timezone: string;
  /** Whether DST is enabled for this timezone. */
  dstEnabled: boolean;
  /** DST start/end strings, e.g. 'M3.4.0/3' (March, 4th week, Sunday, 03:00). */
  dstStart: string;
  dstEnd: string;
  /** Primary NTP server hostname. */
  ntpServer: string;
  /** Telnet daemon enabled. */
  telnetEnabled: boolean;
  /** SSH daemon mode: 0=disabled, 1=LAN+WAN, 2=LAN only. */
  sshMode: 0 | 1 | 2;
  /** SSH port (default 22). */
  sshPort: number;
  /** Allow password auth on SSH (vs key-only). */
  sshPasswordAuth: boolean;
  /** Authorized SSH keys (newline-separated). */
  sshAuthKeys: string;
  /** HTTP/HTTPS LAN ports for the web UI. */
  httpLanPort: number;
  httpsLanPort: number;
  /** Web UI access mode: 0=HTTP only, 1=HTTPS only, 2=Both. */
  httpEnable: 0 | 1 | 2;
  /** Auto-logout in minutes (0 = disabled). */
  httpAutoLogout: number;
  /** Login captcha required after failed attempts. */
  captchaEnabled: boolean;
  /** Power-save mode: 0=performance, 1=balanced, 2=power-save. */
  powerSaveMode: 0 | 1 | 2;
  /** Scheduled reboot. `days` is a 7-char string of 0/1 (Sun..Sat). */
  rebootSchedule: {
    enabled: boolean;
    days: string;
    hour: number;
    minute: number;
  };
}

// ============================================================
// Firmware
// ============================================================

export interface FirmwareStatus {
  /** Currently-running firmware version. */
  current: string;
  /** Latest available version, if known (empty when unchecked or up-to-date). */
  latest: string;
  /** Auto-update check enabled. */
  autoCheckEnabled: boolean;
  /** Time of last successful update check (UNIX seconds, 0 if never). */
  lastCheckedAt: number;
  /** Subscribe to beta channel. */
  betaChannel: boolean;
  /** Auto-check window: 'HH:MM'. */
  checkTime: string;
  /** True while a firmware-check job is running on the router. */
  checking: boolean;
}

// ============================================================
// Wireless: Professional / Advanced settings (per band)
// ============================================================

export interface WirelessAdvancedConfig {
  bandIndex: number;
  band: string;
  /** Radio enabled. */
  radioEnabled: boolean;
  /** Time-based on/off schedule enabled (uses wlN_sched nvram). */
  scheduleEnabled: boolean;
  /** Schedule blob, see ASUS docs (`wlN_sched`). Empty if not set. */
  schedule: string;
  /** AP isolate (clients on this AP can't talk to each other). */
  apIsolate: boolean;
  /** TX power percentage (1–100, ASUS calls this `wl_TxPower`). */
  txPower: number;
  /** RSSI threshold below which clients are kicked (`wl_user_rssi`, negative dBm). */
  rssiThreshold: number;
  /** MU-MIMO enabled (`wl_mumimo`). */
  muMimo: boolean;
  /** OFDMA mode: 0=disabled, 1=DL, 2=UL, 3=DL+UL (`wl_ofdma`). */
  ofdma: 0 | 1 | 2 | 3;
  /** Beamforming variants. */
  txBeamforming: boolean;     // wl_txbf
  txBeamformingI: boolean;    // wl_itxbf
  /** Beacon interval (ms, default 100). */
  beaconInterval: number;
  /** RTS threshold (bytes, default 2347). */
  rtsThreshold: number;
  /** Fragmentation threshold (default 2346). */
  fragThreshold: number;
  /** DTIM interval (default 1). */
  dtim: number;
  /** WMM (Wi-Fi Multimedia) mode: 'on'|'off'|'auto'. */
  wmm: 'on' | 'off' | 'auto';
  /** WMM no-acknowledgement. */
  wmmNoAck: boolean;
  /** WMM APSD (power save). */
  wmmApsd: boolean;
}

// ============================================================
// MAC Filter (per band)
// ============================================================

export type MacFilterMode = 'disabled' | 'allow' | 'deny';

export interface MacFilterConfig {
  bandIndex: number;
  band: string;
  mode: MacFilterMode;
  /** MAC list for the active mode; one entry per allowed/denied client. */
  list: string[];
}

// ============================================================
// Smart Connect (band steering)
// ============================================================

export interface SmartConnectConfig {
  /** Window for steering decisions (seconds). */
  windowSeconds: number;
  /** Number of steering attempts before backing off. */
  attempts: number;
  /** Dwell time after a steer (seconds). */
  dwellSeconds: number;
  /** Bounce-detect: prevent clients from being steered repeatedly. */
  bounceDetect: string;
  /** Per-band steering policy strings (vendor-specific blob). */
  steeringPolicy: Record<string, string>;
  /** Per-band station-select policy. */
  staSelectPolicy: Record<string, string>;
  /** Per-band interface-select policy. */
  ifSelectPolicy: Record<string, string>;
  /** Per-band interface-qualify policy. */
  ifQualifyPolicy: Record<string, string>;
}

// ============================================================
// Switch Control (LAN-side hardware acceleration / port settings)
// ============================================================

export interface SwitchControlConfig {
  /** Jumbo frames support. */
  jumboFrames: boolean;
  /** Hardware NAT acceleration (Broadcom CTF). */
  ctfEnabled: boolean;
  /** Qualcomm SFE alternate path. */
  qcaSfe: boolean;
  /** Generic hardware NAT toggle. */
  hwnat: boolean;
  /** Generic Receive Offload disable. */
  groDisabled: boolean;
  /** LACP (link aggregation) on multi-WAN models. */
  lacpEnabled: boolean;
  /** Bonding policy. */
  bondingPolicy: number;
  /** Force AQR (Aquantia 2.5/5/10G) port speed. 0 = auto. */
  aqrLinkSpeed: number;
}
