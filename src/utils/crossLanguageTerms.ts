/**
 * Everyday concepts in Russian and English, so "Когда приём у стоматолога?" finds
 * "Dentist appointment moved to Tuesday" and "When is the dentist?" finds
 * "Записан к стоматологу". People write notes in a mix of languages; the search
 * has no network and no embedding model, and asking the on-device model for
 * translations costs tens of seconds on a slow phone before the answer even
 * starts, so a small fixed list it is: zero latency, nothing to download, and
 * it only adds words when the question has one of these concepts, so questions
 * in one language rank as before.
 *
 * A form is a word start ("стомат" finds "стоматолога") unless it ends in "=":
 * then the word must be that word up to an ending ("карт=" is "карта"/"карту",
 * not "картошка"; "car=" is "car"/"cars", not "cart"). Forms are lower case, ё as е.
 */
const CONCEPTS: string[][] = [
    // Health
    ['врач', 'доктор', 'терапевт', 'doctor', 'physician'],
    ['стомат', 'дантист', 'зубн', 'зуб=', 'dentist', 'dental', 'tooth', 'teeth'],
    ['педиатр', 'pediatric', 'paediatric'],
    ['больниц', 'поликлин', 'клиник', 'hospital', 'clinic'],
    ['прием', 'appointment'],
    ['лекарств', 'таблетк', 'аптек', 'medicine', 'medication', 'pill=', 'pharmacy'],
    ['прививк', 'вакцин', 'vaccin'],
    ['окулист', 'офтальмолог', 'optometrist', 'ophthalmolog'],
    ['психолог', 'психотерап', 'therapist', 'psycholog'],
    ['ветеринар', 'vet=', 'veterinar'],
    ['стрижк', 'парикмах', 'haircut', 'barber', 'hairdresser'],
    ['спортзал', 'трениров', 'gym=', 'workout'],
    // Money and paperwork
    ['банк', 'bank'],
    ['карт=', 'card='],
    ['оплат', 'заплат', 'pay=', 'payment'],
    ['кредит', 'ипотек', 'loan=', 'mortgage', 'credit'],
    ['налог', 'tax=', 'taxes'],
    ['страхов', 'осаго', 'каско', 'insurance'],
    ['зарплат', 'salary', 'paycheck'],
    ['бюджет', 'budget'],
    ['счет=', 'invoice', 'bill='],
    ['подписк', 'subscription'],
    ['договор', 'контракт', 'contract', 'agreement'],
    ['документ', 'document'],
    ['паспорт', 'passport'],
    ['виз=', 'visa='],
    ['посольств', 'консульств', 'embassy', 'consulate'],
    ['юрист', 'адвокат', 'lawyer', 'attorney'],
    ['аренд', 'квартплат', 'rent='],
    ['коммунал', 'utilities'],
    ['дедлайн', 'deadline'],
    ['цен=', 'стоимост', 'price', 'cost='],
    // Work
    ['встреч', 'созвон', 'совещан', 'meeting', 'meet='],
    ['собеседов', 'интервью', 'interview'],
    ['задач', 'task', 'todo'],
    ['проект', 'project'],
    ['релиз', 'release'],
    ['запуск', 'launch'],
    ['команд', 'team='],
    ['работ', 'work=', 'job='],
    ['ментор', 'наставник', 'mentor'],
    ['идея', 'идеи', 'идею', 'idea'],
    // Home, family, everyday
    ['рожден', 'днюх', 'birthday', 'bday'],
    ['свадьб', 'wedding'],
    ['рождеств', 'christmas', 'xmas'],
    ['подар', 'gift', 'present='],
    ['парол', 'password', 'passcode'],
    ['ключ', 'key='],
    ['адрес', 'address'],
    ['телефон', 'phone'],
    ['позвон', 'звонок', 'звонк', 'call='],
    ['письм', 'email'],
    ['мам=', 'мама', 'мать', 'матер', 'mom=', 'mum=', 'mother'],
    ['пап=', 'папа', 'отец', 'отца', 'отцу', 'dad=', 'father'],
    ['муж=', 'husband'],
    ['жена', 'жене', 'жену', 'женой', 'wife='],
    ['ребен', 'дети', 'детей', 'детям', 'child', 'kid='],
    ['школ', 'school'],
    ['детсад', 'садик', 'kindergarten', 'daycare'],
    ['учител', 'teacher'],
    ['квартир', 'apartment', 'flat='],
    ['ремонт', 'почин', 'repair'],
    ['машин', 'автомобил', 'car=', 'vehicle'],
    ['собак', 'dog=', 'puppy'],
    ['кошк', 'кот=', 'cat=', 'kitten'],
    ['покуп', 'купит', 'магазин', 'buy=', 'shopping', 'grocer'],
    ['молок', 'milk'],
    ['хлеб', 'bread'],
    ['кофе', 'coffee'],
    ['рецепт', 'recipe'],
    ['книг', 'book='],
    ['фильм', 'кино', 'movie', 'film='],
    // Travel
    ['поездк', 'путешеств', 'trip=', 'travel'],
    ['отпуск', 'каникул', 'vacation', 'holiday'],
    ['рейс', 'перелет', 'самолет', 'вылет', 'flight', 'plane='],
    ['аэропорт', 'airport'],
    ['поезд=', 'train='],
    ['билет', 'ticket'],
    ['отел', 'гостиниц', 'hotel'],
    ['такси', 'taxi'],
    ['выходн', 'weekend'],
    // Days and months
    ['понедельн', 'monday'],
    ['вторник', 'tuesday'],
    ['сред=', 'wednesday'],
    ['четверг', 'thursday'],
    ['пятниц', 'friday'],
    ['суббот', 'saturday'],
    ['воскресен', 'sunday'],
    ['январ', 'january'],
    ['феврал', 'february'],
    ['март=', 'march='],
    ['апрел', 'april'],
    ['июн=', 'june'],
    ['июл=', 'july'],
    ['август', 'august'],
    ['сентябр', 'september'],
    ['октябр', 'october'],
    ['ноябр', 'november'],
    ['декабр', 'december'],
];

export interface TermForm {
    text: string;
    /** The word must be this word up to an ending, not just start with it. */
    whole: boolean;
}

const parsed: TermForm[][] = CONCEPTS.map((forms) => forms.map((form) => (
    form.endsWith('=') ? { text: form.slice(0, -1), whole: true } : { text: form, whole: false }
)));

/**
 * Whether `word` is `form`. `base` reduces a word to its base without the ending
 * (the search's own `wordBase`), passed in to keep one definition of it.
 */
export const matchesForm = (word: string, form: TermForm, base: (word: string) => string): boolean => {
    if (form.whole) return word === form.text || (word.startsWith(form.text) && base(word) === form.text);
    return word.startsWith(form.text);
};

/** Forms of the same concept in other words and languages, for a word of a question. */
export const crossLanguageForms = (word: string, base: (word: string) => string): TermForm[] => {
    const found: TermForm[] = [];
    for (const forms of parsed) {
        if (!forms.some((form) => matchesForm(word, form, base))) continue;
        for (const form of forms) {
            // The word itself is matched by the search already.
            if (!matchesForm(word, form, base)) found.push(form);
        }
    }
    return found;
};
