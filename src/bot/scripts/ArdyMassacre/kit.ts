import { FOOD_OPTIONS, foodHealAmount } from '../../api/combat/food.js';
import { rankedMeleeArmour } from '../../api/ai/quests/armour.js';
import { wieldable } from '../../api/ai/quests/weapons.js';

const foods = [...FOOD_OPTIONS].sort((a, b) => foodHealAmount(b) - foodHealAmount(a));

export function bestFood(items: string[]) {
    const stock = new Set(items.map(name => name.toLowerCase()));
    return foods.find(name => stock.has(name.toLowerCase()));
}

export function selectKit(items: string[], attack: number, defence: number, quests: string[]) {
    const stock = new Map(items.map(name => [name.toLowerCase(), name]));
    const have = (name: string) => stock.has(name.toLowerCase());
    const completed = (quest: string) => quests.includes(quest);
    const weapon = wieldable(attack, completed)
        .flatMap(w => w.name === 'Dragon dagger' ? ['Dragon dagger(p)', w.name] : [w.name]).find(have);
    const armour = rankedMeleeArmour(defence, completed);
    const slots = [
        ...['hat', 'torso', 'legs', 'lefthand'].map(slot => armour.filter(i => i.slot === slot).map(i => i.name)),
        ['Amulet of glory', 'Amulet of glory(1)', 'Amulet of glory(2)', 'Amulet of glory(3)', 'Amulet of glory(4)', 'Amulet of strength', 'Amulet of power', 'Amulet of accuracy', 'Amulet of defence'],
        ["Klank's gauntlets", 'Chaos gauntlets', 'Goldsmith gauntlets', 'Cooking gauntlets', 'Steel gauntlets', 'Leather gloves'],
        ['Climbing boots', 'Leather boots', 'Boots of lightness'],
        ['Ring of wealth', 'Ring of recoil'],
        [...(completed('Legends Quest') ? ['Cape of legends'] : []), 'Obsidian cape', 'Black cape', 'Red cape', 'Blue cape', 'Green cape']
    ];
    const gear = weapon ? [weapon] : [];
    for (const choices of slots) {
        const name = choices.find(have);
        if (name) gear.push(stock.get(name.toLowerCase())!);
    }
    return { weapon, gear, food: bestFood(items) };
}
