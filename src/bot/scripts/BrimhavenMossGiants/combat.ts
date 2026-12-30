import { ArmAutocast as AutocastTask, GearEquip as GearTask, SetAttackStyle as StyleTask } from '../../api/combat/giants/tasks.js';
import { cfg } from './config.js';
import type BrimhavenMossGiants from './BrimhavenMossGiants.js';

export class GearEquip extends GearTask {
    constructor(bot: BrimhavenMossGiants) {
        super(bot, cfg, 'refill');
    }
}

export class SetAttackStyle extends StyleTask {
    constructor(bot: BrimhavenMossGiants) {
        super(bot, cfg);
    }
}

export class ArmAutocast extends AutocastTask {
    constructor(bot: BrimhavenMossGiants) {
        super(bot, cfg);
    }
}
