import { USER_ID_MAX_LENGTH } from '@app/contracts';

import type { Random } from './random.ts';

interface Script {
  script: string;
  first: readonly string[];
  last: readonly string[];
  digits?: string;
}

// Real people's names, so X-User-Id carries every script the page may send (ASSUMPTIONS 3.5).
const SCRIPTS: readonly (readonly [Script, number])[] = [
  [
    {
      script: 'English',
      first: [
        'Alice',
        'James',
        'Sophie',
        'Liam',
        'Grace',
        'Noah',
        'Emma',
        'Henry',
        "O'Neil",
        'Zoë',
      ],
      last: ['Smith', 'Brown', 'Taylor', 'Walker', 'Clarke', 'Hughes', 'Wright', 'Evans'],
    },
    35,
  ],
  [
    {
      script: 'Arabic',
      first: ['محمد', 'فاطمة', 'أحمد', 'ليلى', 'عمر', 'نور', 'يوسف', 'سارة', 'خالد', 'ريم', 'مريم'],
      last: ['الأحمد', 'الخطيب', 'النجار', 'الحسيني', 'العلي', 'الزعبي', 'المصري', 'حداد'],
      digits: '٠١٢٣٤٥٦٧٨٩',
    },
    35,
  ],
  [
    {
      script: 'Chinese',
      first: ['伟', '芳', '娜', '敏', '静', '强'],
      last: ['李', '王', '张', '刘', '陈'],
    },
    4,
  ],
  [
    {
      script: 'Japanese',
      first: ['さくら', '健太', '陽菜', '蓮'],
      last: ['佐藤', '鈴木', '高橋'],
    },
    3,
  ],
  [{ script: 'Korean', first: ['민준', '서연', '지우'], last: ['김', '이', '박'] }, 3],
  [
    {
      script: 'Cyrillic',
      first: ['Алексей', 'Мария', 'Иван', 'Ольга'],
      last: ['Иванова', 'Петров', 'Смирнов'],
    },
    4,
  ],
  [
    {
      script: 'Greek',
      first: ['Νίκος', 'Ελένη', 'Γιώργος'],
      last: ['Παπαδόπουλος', 'Κωνσταντίνου'],
    },
    3,
  ],
  [
    {
      script: 'Devanagari',
      first: ['अनन्या', 'राहुल', 'प्रिया'],
      last: ['शर्मा', 'वर्मा'],
      digits: '०१२३४५६७८९',
    },
    3,
  ],
  [{ script: 'Hebrew', first: ['נועה', 'דניאל', 'יעל'], last: ['כהן', 'לוי'] }, 3],
  [
    { script: 'Turkish', first: ['Çağla', 'Şükrü', 'İlkay', 'Gülşen'], last: ['Öztürk', 'Yılmaz'] },
    3,
  ],
  [{ script: 'Thai', first: ['สมชาย', 'มาลี'], last: ['ใจดี', 'ศรีสุข'] }, 2],
  [{ script: 'Georgian', first: ['ნინო', 'გიორგი'], last: ['ბერიძე', 'კაპანაძე'] }, 1],
  [{ script: 'Vietnamese', first: ['Hằng', 'Đức', 'Thảo'], last: ['Nguyễn Thị', 'Trần'] }, 1],
];

export interface Name {
  name: string;
  script: string;
}

/**
 * A name nobody else in this or another run has: a real first and last name, then the run's tag
 * and the person's number (in the script's own digits where it has them).
 */
export function personName(random: Random, runTag: string, index: number): Name {
  const s = random.weighted(SCRIPTS);
  const digits = s.digits;
  const number = digits
    ? String(index).replace(/\d/g, (d) => digits[Number(d)] as string)
    : String(index);
  const full = `${random.pick(s.first)} ${random.pick(s.last)} ${runTag}${number}`;
  return { name: [...full].slice(-USER_ID_MAX_LENGTH).join(''), script: s.script };
}

/**
 * Two people whose names look the same but are different strings: `é` precomposed (NFC) and
 * `e` + combining acute (NFD). ASSUMPTIONS 3.5 says they are two users.
 */
export function lookalikeNames(runTag: string): [string, string] {
  const base = `José Ruiz ${runTag}`;
  return [base.normalize('NFC'), base.normalize('NFD')];
}
