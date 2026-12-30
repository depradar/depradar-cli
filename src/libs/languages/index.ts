import { javascript } from './javascript/language';
import { python } from './python/language';
import { LanguageModule } from './types';

/** Every language the CLI can read, in the order they are shown. */
export const LANGUAGES: LanguageModule[] = [javascript, python];
