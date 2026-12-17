import { ScriptRegistry } from '../runtime/ScriptRegistry.js';
import { builtins } from './builtins.js';

ScriptRegistry.installBuiltins(builtins);
