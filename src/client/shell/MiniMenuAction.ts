export const enum MiniMenuAction {
    _PRIORITY = 2000,

    TGT_LOC = 899,
    OP_LOC1 = 625,
    OP_LOC2 = 721,
    OP_LOC3 = 743,
    OP_LOC4 = 357,
    OP_LOC5 = 1071,
    USEHELD_ONLOC = 810,

    TGT_NPC = 240,
    OP_NPC1 = 242,
    OP_NPC2 = 209,
    OP_NPC3 = 309,
    OP_NPC4 = 852,
    OP_NPC5 = 793,
    USEHELD_ONNPC = 829,

    TGT_OBJ = 370,
    OP_OBJ1 = 139,
    OP_OBJ2 = 778,
    OP_OBJ3 = 617,
    OP_OBJ4 = 224,
    OP_OBJ5 = 662,
    USEHELD_ONOBJ = 111,

    TGT_PLAYER = 131,
    OP_PLAYER1 = 639,
    ACCEPT_DUELREQ = 957,
    OP_PLAYER2 = 499,
    OP_PLAYER3 = 27,
    OP_PLAYER4 = 387,
    ACCEPT_TRADEREQ = 507,
    OP_PLAYER5 = 185,
    USEHELD_ONPLAYER = 275,

    TGT_HELD = 563,
    OP_HELD1 = 694,
    OP_HELD2 = 962,
    OP_HELD3 = 795,
    OP_HELD4 = 681,
    OP_HELD5 = 100,
    USEHELD_ONHELD = 398,

    INV_BUTTON1 = 582,
    INV_BUTTON2 = 113,
    INV_BUTTON3 = 555,
    INV_BUTTON4 = 331,
    INV_BUTTON5 = 354,

    WALK = 718,

    MARKET_CANCEL = 998,
    MARKET_COLLECT = 999,
    IF_BUTTON = 231,
    TGT_BUTTON = 274,
    CLOSE_BUTTON = 737,
    TOGGLE_BUTTON = 435,
    SELECT_BUTTON = 225,
    PAUSE_BUTTON = 997,

    USEHELD_START = 102,

    OP_LOC6 = 1381,
    OP_NPC6 = 1714,
    OP_OBJ6 = 1152,
    OP_HELD6 = 1328,

    CANCEL = 1106,

    ABUSE_REPORT = 524,

    FRIENDLIST_ADD = 605,
    IGNORELIST_ADD = 47,
    FRIENDLIST_DEL = 513,
    IGNORELIST_DEL = 884,

    MESSAGE_PRIVATE = 902,
}

export const NPC_OPS = [MiniMenuAction.OP_NPC1, MiniMenuAction.OP_NPC2, MiniMenuAction.OP_NPC3, MiniMenuAction.OP_NPC4, MiniMenuAction.OP_NPC5] as const;
export const PLAYER_OPS = [MiniMenuAction.OP_PLAYER1, MiniMenuAction.OP_PLAYER2, MiniMenuAction.OP_PLAYER3, MiniMenuAction.OP_PLAYER4, MiniMenuAction.OP_PLAYER5] as const;
export const LOC_OPS = [MiniMenuAction.OP_LOC1, MiniMenuAction.OP_LOC2, MiniMenuAction.OP_LOC3, MiniMenuAction.OP_LOC4, MiniMenuAction.OP_LOC5] as const;
export const OBJ_OPS = [MiniMenuAction.OP_OBJ1, MiniMenuAction.OP_OBJ2, MiniMenuAction.OP_OBJ3, MiniMenuAction.OP_OBJ4, MiniMenuAction.OP_OBJ5] as const;
export const HELD_OPS = [MiniMenuAction.OP_HELD1, MiniMenuAction.OP_HELD2, MiniMenuAction.OP_HELD3, MiniMenuAction.OP_HELD4, MiniMenuAction.OP_HELD5] as const;
export const INV_BUTTONS = [MiniMenuAction.INV_BUTTON1, MiniMenuAction.INV_BUTTON2, MiniMenuAction.INV_BUTTON3, MiniMenuAction.INV_BUTTON4, MiniMenuAction.INV_BUTTON5] as const;
