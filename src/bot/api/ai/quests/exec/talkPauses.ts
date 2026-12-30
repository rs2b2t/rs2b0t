/** A page turn's worth of quiet, for a talk whose script may go on after the chat shut. */
export const DIALOG_GAP_MS = 1500;

/** What is left to wait once the chat is shut and a tick has passed: the rest of that tick's packets. */
const SHUT_GAP_MS = 300;

// Why: a script that ends shuts the chat for good in the same tick; only one that shuts it itself and then holds the player (if_close; p_delay) can speak, hand over or teleport later.

/** People whose Talk-to scripts shut the chat, hold the player and go on. */
export const PAUSING_TALKS: ReadonlySet<string> = new Set([
    'Al Shabim', 'Alomone', 'Alrena', 'Ana', 'Aubury', 'Baraek', 'Barmaid', 'Bartender', 'Bedabin Nomad Guard', 'Blurberry', 'Bonzara', 'Brimstail',
    'Captain Barnaby', 'Captain Rovin', 'Captain Shanks', 'Captain Siad', 'Captain Tobias', 'Chancy', 'Charlie', 'Cook', 'Curpile Fyod',
    'Customs officer', 'Daero', 'Dark mage', 'Drezel', 'Dwarf Commander', 'Dwarf youngster', 'Eadgar', 'Echned Zekin', 'Elder Guard', 'Elena',
    'Enclave guard', 'Female slave', 'Femi', 'Filliman Tarlock', 'Fisherman', 'Foreman', 'Fred the Farmer', 'Garkor', 'General Khazard', 'Gertrude',
    'Glough', 'Gnome ball referee', 'Gnome pilot', 'Golrie', 'Gorad', 'Guard', 'Gujuo', 'Hans', 'Harold', 'Hazelmere', 'Hengrad', 'Holgart', 'Hops',
    'Jeremy Servil', 'Justin Servil', 'Kamen', 'Kebab seller', 'Kent', 'Kilron', 'King Bolren', 'King Narnode Shareen', 'Klank', 'Koftik', 'Kolodion',
    'Kruk', 'Legends Guard', 'Lubufu', 'Lumdo', 'Lunderwin', 'Luthas', 'Male slave', 'Manni the Reveller', 'Mercenary', 'Mercenary Captain',
    'Mine cart driver', 'Monk of Entrana', 'Monkey Minder', 'Nature Spirit', 'Ned', 'Nilhoof', 'Omart', 'Oracle', 'Peer the Seer',
    'Professor Oddenstein', 'Sailor', 'Seaman Lorris', 'Seaman Thresnor', 'Sedridor', 'Seer', 'Shantay', 'Sir Prysin', 'Spirit of Scorpius', 'Tamayu',
    'Thormac', 'Timfraku', 'Tinsay', 'Toban', 'Traiborn', 'Ungadulu', 'Veliaf Hurtz', 'Watchtower wizard', 'Waydar', 'Winelda', 'Wizard',
    'Wizard Cromperty', 'Wizard Distentor', 'Yohnus', 'Zambo', 'Zoo keeper', 'Zooknock'
].map(name => name.toLowerCase()));

/** How long the chat with this person may stay shut before the talk counts as over. */
export function talkGapMs(npcName: string): number {
    return PAUSING_TALKS.has(npcName.toLowerCase()) ? DIALOG_GAP_MS : SHUT_GAP_MS;
}
