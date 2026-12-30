import type ClientNpc from '#/client/dash3d/ClientNpc.js';
import type ClientObj from '#/client/dash3d/ClientObj.js';
import type ClientPlayer from '#/client/dash3d/ClientPlayer.js';
import type CollisionMap from '#/client/dash3d/CollisionMap.js';
import type World from '#/client/dash3d/World.js';
import type LinkList from '#/client/datastruct/LinkList.js';
import type Packet from '#/client/io/Packet.js';

export interface RawClient {
    ingame: boolean;
    stream: object | null;
    modalCloseGeneration: number;
    sceneState: number;

    mapBuildBaseX: number;
    mapBuildBaseZ: number;
    /** Local x of the map flag, 0 when there is none. */
    minimapFlagX: number;
    minimapFlagZ: number;
    minusedlevel: number;

    localPlayer: ClientPlayer | null;
    players: (ClientPlayer | null)[];
    playerIds: Int32Array;
    playerCount: number;
    npc: (ClientNpc | null)[];
    npcIds: Int32Array;
    npcCount: number;
    selfSlot: number;

    statBaseLevel: Int32Array;
    statEffectiveLevel: Int32Array;
    statXP: Int32Array;
    statSessionGeneration: number;
    statSeenGeneration: Int32Array;
    invUpdateState: Map<number, { generation: number; fullGeneration: number; transmitting: boolean }>;
    runenergy: number;
    runweight: number;

    var: number[];

    chatType: Int32Array;
    chatUsername: (string | null)[];
    chatText: (string | null)[];
    addChat(type: number, text: string, sender: string): void;

    menuNumEntries: number;
    menuOption: string[];
    menuAction: Int32Array;
    menuParamA: Int32Array;
    menuParamB: Int32Array;
    menuParamC: Int32Array;

    chatModalId: number;
    mainModalId: number;
    sideModalId: number;

    world: World | null;
    groundObj: (LinkList<ClientObj> | null)[][][];

    collision: (CollisionMap | null)[];

    sideIcon: number[];

    resumedPauseButton: boolean;
    dialogInputOpen: boolean;

    doAction(optionId: number): void;
    tryMove(srcX: number, srcZ: number, dx: number, dz: number, tryNearest: boolean, locWidth: number, locLength: number, locAngle: number, locShape: number, forceapproach: number, type: number): boolean;
    /** Local scene path from the last successful `tryMove`, source through destination. */
    lastWalkPathLocal?: { x: number; z: number }[];

    out: Packet;

    ptype0: number;
    tcpIn(): Promise<boolean>;

    loginUser: string;
    loginPass: string;
    loginAttempt: object | null;
    loginMes1: string;
    loginMes2: string;
    startLogin(username: string, password: string): boolean;
    login(username: string, password: string, reconnect: boolean): Promise<void>;

    activeIcon: number;

    redrawSide: boolean;
    redrawIcons: boolean;
    /** ms per client logic tick; cycle-stamped state has to be read against it. */
    deltime: number;

    overlayPos(sceneX: number, sceneZ: number, height: number): { x: number; y: number } | null;
    /** Scene to areaGame projection without the 4px canvas offset. Optional on older builds. */
    projectAreaGame?(sceneX: number, sceneZ: number, height: number): { x: number; y: number } | null;
}

export const SELF_TEST = [
    'ingame',
    'stream',
    'modalCloseGeneration',
    'sceneState',
    'mapBuildBaseX',
    'mapBuildBaseZ',
    'minimapFlagX',
    'minimapFlagZ',
    'minusedlevel',
    'localPlayer',
    'players',
    'playerIds',
    'playerCount',
    'npc',
    'npcIds',
    'npcCount',
    'selfSlot',
    'statBaseLevel',
    'statEffectiveLevel',
    'statXP',
    'statSessionGeneration',
    'statSeenGeneration',
    'invUpdateState',
    'runenergy',
    'runweight',
    'var',
    'chatType',
    'chatUsername',
    'chatText',
    'addChat',
    'menuNumEntries',
    'menuOption',
    'menuAction',
    'menuParamA',
    'menuParamB',
    'menuParamC',
    'chatModalId',
    'mainModalId',
    'sideModalId',
    'world',
    'groundObj',
    'collision',
    'sideIcon',
    'resumedPauseButton',
    'dialogInputOpen',
    'doAction',
    'tryMove',
    'lastWalkPathLocal',
    'out',
    'ptype0',
    'tcpIn',
    'deltime',
    'loginUser',
    'loginPass',
    'loginAttempt',
    'loginMes1',
    'loginMes2',
    'startLogin',
    'login',
    'activeIcon',
    'redrawSide',
    'redrawIcons',
    'overlayPos',
    'projectAreaGame'
] as const satisfies readonly (keyof RawClient)[];

type AssertNever<T extends never> = T;
type _ManifestComplete = AssertNever<Exclude<keyof RawClient, (typeof SELF_TEST)[number]>>;
