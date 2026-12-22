// Builds src/words.data.json from the SCOWL-derived `wordlist-english` package.
// answers: common words a player will know. guesses: every accepted word.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const lists = createRequire(import.meta.url)('wordlist-english');

const tier = n => [...lists[`english/${n}`], ...(lists[`english/american/${n}`] ?? [])];
const british = [10, 20, 35, 40, 50, 55, 60, 70].flatMap(n => lists[`english/british/${n}`] ?? []);
const upTo = max => [10, 20, 35, 40, 50, 55, 60, 70].filter(n => n <= max).flatMap(tier);

// Never used as an answer. Stems match anywhere at the start of the word.
const BLOCK_STEMS = ['anal', 'anus', 'arse', 'aryan', 'ass', 'bast', 'bimbo', 'bitch', 'bloods', 'boob', 'bong', 'boner', 'bugger', 'butt', 'chink', 'clit', 'cock', 'coke', 'condom', 'coon', 'crap', 'cripp', 'cum', 'cunt', 'damn', 'dago', 'darkie', 'dick', 'dildo', 'dyke', 'enema', 'erotic', 'fag', 'fart', 'fatso', 'feces', 'fuck', 'gook', 'goy', 'gypsy', 'gyp', 'half', 'heroin', 'hitler', 'homo', 'honky', 'hooker', 'horny', 'hymen', 'incest', 'jew', 'jihad', 'jizz', 'kike', 'kinky', 'lesbo', 'lezz', 'lust', 'lynch', 'mafia', 'maim', 'molest', 'mulatt', 'murder', 'muslim', 'nazi', 'negro', 'nigg', 'nipple', 'nude', 'nympho', 'opium', 'orgasm', 'orgy', 'paki', 'pansy', 'pecker', 'pedo', 'penis', 'piss', 'poof', 'poop', 'porn', 'prick', 'pube', 'pubic', 'pussy', 'queer', 'racis', 'rape', 'rapi', 'rapist', 'rectum', 'retard', 'savage', 'scrot', 'semen', 'sex', 'shag', 'shit', 'skank', 'slag', 'slave', 'slut', 'smut', 'snot', 'sodom', 'spastic', 'sperm', 'spic', 'suicid', 'tard', 'teat', 'testes', 'testis', 'tit', 'tits', 'titty', 'torture', 'tramp', 'tranny', 'turd', 'twat', 'urine', 'vagina', 'virgin', 'vomit', 'vulva', 'wank', 'weed', 'wetback', 'whore', 'wog', 'wop', 'yid', 'cancer', 'corpse', 'kidnap', 'suicide', 'typhus', 'tumor', 'bigot', 'ghetto', 'hostage', 'killer', 'killing', 'terror', 'warhead', 'massacr', 'abort', 'god', 'gay', 'gun', 'hiv', 'ova', 'pee', 'sod', 'pox', 'nig', 'hag', 'lsd', 'std', 'inc', 'usa', 'etc', 'pos', 'para', 'hrs', 'ftp', 'faq', 'gnu', 'cdr', 'nth', 'mrs', 'eh', 'ism', 'isms', 'doc', 'exec', 'sis', 'mu', 'nu', 'rho', 'chi', 'phi', 'psi', 'eta', 'tau'];
const SAFE = new Set(['asset', 'assets', 'assert', 'assess', 'assign', 'assist', 'assume', 'assure', 'button', 'butter', 'title', 'titles', 'cocktail', 'cocoon', 'dickens', 'halfway', 'bastion', 'baste', 'cumin', 'rapid', 'rapids', 'tithe', 'shaggy', 'slags', 'tardy', 'assort', 'assail', 'analog', 'hominy', 'godly', 'peel', 'peep', 'peer', 'peeve', 'docile', 'dock', 'docket', 'doctor', 'muck', 'mud', 'mug', 'mule', 'mum', 'must', 'mute', 'chic', 'chick', 'chicken', 'chief', 'child', 'chill', 'chilly', 'chime', 'chimney', 'chimp', 'chin', 'chip', 'chisel', 'phantom', 'incline', 'include', 'income', 'inch', 'incur', 'null', 'numb', 'number', 'nurse', 'nut', 'nurture', 'nutmeg', 'nudge', 'nugget', 'nuclear', 'nucleus', 'nuisance', 'para', 'parade', 'paradox', 'parasol', 'pose', 'posh', 'posse', 'possess', 'post', 'postage', 'postal', 'poster', 'posture', 'positive', 'mural', 'muscle', 'museum', 'mushy', 'music', 'musical', 'mustard', 'mutter', 'mutton', 'muzzle', 'mumble', 'mummy', 'munch', 'mundane', 'muffin', 'muffle', 'muggy', 'multi', 'tauten', 'taunt', 'taut', 'gayly', 'china', 'chat', 'gunner', 'gunk', 'ovation', 'paragon', 'parable', 'sister', 'execute', 'posy', 'positron', 'position', 'husk', 'doctrine', 'odd', 'soda', 'sodium', 'incense', 'inches', 'mushroom', 'mystery', 'null']);
const blocked = w => !SAFE.has(w) && BLOCK_STEMS.some(b => w.startsWith(b));

const out = {};
for (const len of [3, 4, 5, 6, 7]) {
  const ok = w => new RegExp(`^[a-z]{${len}}$`).test(w);
  const all = new Set([...upTo(70), ...british].filter(ok));
  const every = new Set(upTo(70));
  const inflected = w => {
    if (/[^s]s$/.test(w) && !/(us|is)$/.test(w) && (every.has(w.slice(0, -1)) || every.has(w.slice(0, -2)) || every.has(w.slice(0, -3) + 'y'))) return true;
    if (/ed$/.test(w) && (every.has(w.slice(0, -1)) || every.has(w.slice(0, -2)) || every.has(w.slice(0, -3)))) return true;
    if (/ing$/.test(w) && (every.has(w.slice(0, -3)) || every.has(w.slice(0, -3) + 'e') || every.has(w.slice(0, -4)))) return true;
    if (/(ier|iest)$/.test(w) && every.has(w.replace(/i(er|est)$/, 'y'))) return true;
    if (/(er|est)$/.test(w) && len >= 6 && every.has(w.replace(/(er|est)$/, '')) && every.has(w.replace(/(er|est)$/, '') + 'est')) return true;
    return false;
  };
  const pick = max => new Set(upTo(max).filter(w => ok(w) && !blocked(w) && !inflected(w)));
  const common = pick(10);          // the most frequent words in English
  const easy = pick(20);            // everyday words
  const full = pick(35);            // everything a well-read player knows
  out[len] = {
    common: [...common].sort().join(''),
    easy: [...easy].filter(w => !common.has(w)).sort().join(''),
    more: [...full].filter(w => !easy.has(w)).sort().join(''),
    guess: [...all].filter(w => !full.has(w)).sort().join(''),
  };
  console.log(len, 'common', common.size, 'easy', easy.size, 'full', full.size, 'accepted', all.size);
}
writeFileSync(new URL('../src/words.data.json', import.meta.url), JSON.stringify(out));
