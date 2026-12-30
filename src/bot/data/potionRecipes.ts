import { potionHerbByName } from './herbs.js';
import { potionSecondaryByName } from './potionSecondaries.js';

function recipe(name: string, level: number, herbName: string, secondaryName: string) {
    const herb = potionHerbByName(herbName);
    const secondary = potionSecondaryByName(secondaryName);
    if (herb?.name !== herbName || secondary?.name !== secondaryName) throw new Error(`Unknown ingredient for ${name}`);
    return { name, level, herb, secondary };
}

export const POTION_RECIPES = [
    recipe('Attack potion', 3, 'Guam leaf', 'Eye of newt'),
    recipe('Antipoison', 5, 'Marrentill', 'Unicorn horn dust'),
    recipe('Strength potion', 12, 'Tarromin', 'Limpwurt root'),
    recipe('Restore potion', 22, 'Harralander', "Red spiders' eggs"),
    recipe('Energy potion', 26, 'Harralander', 'Chocolate dust'),
    recipe('Defence potion', 30, 'Ranarr weed', 'White berries'),
    recipe('Agility potion', 34, 'Toadflax', "Toad's legs"),
    recipe('Prayer potion', 38, 'Ranarr weed', 'Snape grass'),
    recipe('Super attack', 45, 'Irit leaf', 'Eye of newt'),
    recipe('Superantipoison', 48, 'Irit leaf', 'Unicorn horn dust'),
    recipe('Fishing potion', 50, 'Avantoe', 'Snape grass'),
    recipe('Super energy', 52, 'Avantoe', 'Mort myre fungi'),
    recipe('Super strength', 55, 'Kwuarm', 'Limpwurt root'),
    recipe('Weapon poison', 60, 'Kwuarm', 'Dragon scale dust'),
    recipe('Super restore', 63, 'Snapdragon', "Red spiders' eggs"),
    recipe('Super defence', 66, 'Cadantine', 'White berries'),
    recipe('Antifire potion', 69, 'Lantadyme', 'Dragon scale dust'),
    recipe('Ranging potion', 72, 'Dwarf weed', 'Wine of zamorak'),
    recipe('Magic potion', 76, 'Lantadyme', 'Potato cactus'),
    recipe('Zamorak potion', 78, 'Torstol', 'Jangerberries')
] as const;

export type PotionRecipe = typeof POTION_RECIPES[number];

export function legacyPotionRecipe(read: (key: string) => string | undefined): PotionRecipe | undefined {
    const ingredient = (key: string, fallback: string) => {
        const choice = read(key);
        return choice && choice !== 'Custom' ? choice : read(key + 'Custom') ?? fallback;
    };
    const herb = potionHerbByName(ingredient('herb', 'Guam leaf'));
    const secondary = potionSecondaryByName(ingredient('secondary', 'Eye of newt'));
    return POTION_RECIPES.find(r => r.herb === herb && r.secondary === secondary);
}
