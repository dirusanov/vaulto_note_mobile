"""Marketing copy for every banner, in the app's 10 interface languages.

PHONE[lang] = 8 phone banners, in funnel order:  (eyebrow, [line1, line2], sub)
TABLET[lang] = 5 tablet banners:                  (eyebrow, [line1, line2], sub)
FG[lang] = feature graphic:                        ([line1, line2], sub, [chip1, chip2, chip3])

Only claim shipped behaviour (see ../README.md). Raw screens: ru uses raw/ru, every other
language uses raw/en (the app UI inside the frame is English there).
"""

PHONE_KEYS = ["01_record", "02_offline", "03_handwriting", "03_ask", "04_tasks",
              "05_meeting", "06_private", "07_organized"]
TABLET_KEYS = ["t1_handwriting", "t2_pdf", "t3_record", "t4_grid", "t5_dark"]

PHONE = {
 "en": [
  ("VOICE TO TEXT", ["Speak.", "It's text."], "Talk, and your words become clean, editable text in seconds."),
  ("WORKS OFFLINE", ["Works in", "airplane mode."], "Download the models once: speech recognition and AI then run right on your phone."),
  ("WRITE BY HAND", ["Write it.", "Draw it."], "Handwrite, sketch and highlight with a stylus or your finger, right in your notes."),
  ("ASK YOUR NOTES", ["Ask your", "notes."], "Get answers from your own notes, with numbered sources you can open."),
  ("TASKS & REMINDERS", ["Tasks from", "your voice."], "AI finds the to-dos and dates in a note. One tap sets a reminder."),
  ("MEETING NOTES", ["Meetings,", "summed up."], "A summary, key points and action items from a meeting transcript."),
  ("PRIVATE BY DESIGN", ["Your notes.", "Yours alone."], "Notes are stored encrypted. Protected notes never leave your phone unencrypted."),
  ("ALL YOUR NOTES", ["Everything", "in one place."], "Voice notes, checklists and #tags, in a light or dark theme."),
 ],
 "ru": [
  ("ГОЛОС В ТЕКСТ", ["Говорите.", "Текст готов."], "Скажите мысль вслух и получите чистый текст, готовый к правке."),
  ("БЕЗ ИНТЕРНЕТА", ["Работает", "в авиарежиме."], "Скачайте модели один раз: распознавание речи и ИИ работают прямо на телефоне."),
  ("ОТ РУКИ", ["Пишите.", "Рисуйте."], "Пишите от руки, рисуйте и выделяйте стилусом или пальцем прямо в заметках."),
  ("ВОПРОСЫ ПО ЗАМЕТКАМ", ["Спросите", "свои заметки."], "Ответы из ваших же заметок, с пронумерованными источниками."),
  ("ЗАДАЧИ И НАПОМИНАНИЯ", ["Задачи", "из голоса."], "ИИ находит дела и сроки в заметке. Напоминание ставится одним касанием."),
  ("ИТОГИ ВСТРЕЧ", ["Встречи —", "в итогах."], "Краткое содержание, ключевые пункты и задачи из расшифровки встречи."),
  ("ПРИВАТНОСТЬ В ОСНОВЕ", ["Ваши заметки.", "Только ваши."], "Заметки хранятся зашифрованными. Защищённые не покидают телефон в открытом виде."),
  ("ВСЕ ЗАМЕТКИ", ["Всё нужное", "в одном месте."], "Голосовые заметки, чек-листы и #теги, в светлой или тёмной теме."),
 ],
 "de": [
  ("SPRACHE ZU TEXT", ["Sprechen.", "Fertig ist der Text."], "Sag es laut – und in Sekunden steht da sauberer, bearbeitbarer Text."),
  ("FUNKTIONIERT OFFLINE", ["Läuft auch im", "Flugmodus."], "Modelle einmal laden: Spracherkennung und KI laufen dann direkt auf dem Handy."),
  ("VON HAND", ["Schreiben.", "Zeichnen."], "Schreib, skizziere und markiere mit Stift oder Finger – direkt in deinen Notizen."),
  ("FRAG DEINE NOTIZEN", ["Frag deine", "Notizen."], "Antworten aus deinen eigenen Notizen, mit nummerierten Quellen zum Öffnen."),
  ("AUFGABEN & ERINNERUNGEN", ["Aufgaben aus", "deiner Stimme."], "Die KI findet To-dos und Termine in einer Notiz. Ein Tipp setzt die Erinnerung."),
  ("MEETING-NOTIZEN", ["Meetings,", "auf den Punkt."], "Zusammenfassung, Kernpunkte und Aufgaben aus dem Meeting-Transkript."),
  ("PRIVAT VON GRUND AUF", ["Deine Notizen.", "Nur deine."], "Notizen werden verschlüsselt gespeichert. Geschützte verlassen das Handy nie unverschlüsselt."),
  ("ALLE NOTIZEN", ["Alles", "an einem Ort."], "Sprachnotizen, Checklisten und #Tags – hell oder dunkel."),
 ],
 "es": [
  ("VOZ A TEXTO", ["Habla.", "Ya es texto."], "Di tu idea en voz alta y obtén un texto limpio y editable en segundos."),
  ("SIN INTERNET", ["Funciona en", "modo avión."], "Descarga los modelos una vez: el reconocimiento de voz y la IA funcionan en tu móvil."),
  ("A MANO", ["Escribe.", "Dibuja."], "Escribe a mano, dibuja y resalta con lápiz óptico o con el dedo, dentro de tus notas."),
  ("PREGUNTA A TUS NOTAS", ["Pregunta a", "tus notas."], "Respuestas sacadas de tus propias notas, con fuentes numeradas que puedes abrir."),
  ("TAREAS Y RECORDATORIOS", ["Tareas desde", "tu voz."], "La IA encuentra tareas y fechas en una nota. Un toque y tienes el recordatorio."),
  ("NOTAS DE REUNIÓN", ["Reuniones,", "resumidas."], "Resumen, puntos clave y tareas a partir de la transcripción de una reunión."),
  ("PRIVADO DESDE EL DISEÑO", ["Tus notas.", "Solo tuyas."], "Las notas se guardan cifradas. Las protegidas nunca salen del móvil sin cifrar."),
  ("TODAS TUS NOTAS", ["Todo", "en un lugar."], "Notas de voz, listas y #etiquetas, en tema claro u oscuro."),
 ],
 "fr": [
  ("VOIX EN TEXTE", ["Parlez.", "C'est écrit."], "Dites votre idée à voix haute et obtenez un texte propre et modifiable en quelques secondes."),
  ("HORS LIGNE", ["Fonctionne en", "mode avion."], "Téléchargez les modèles une fois : la reconnaissance vocale et l'IA tournent sur votre téléphone."),
  ("À LA MAIN", ["Écrivez.", "Dessinez."], "Écrivez à la main, dessinez et surlignez au stylet ou au doigt, directement dans vos notes."),
  ("INTERROGEZ VOS NOTES", ["Interrogez", "vos notes."], "Des réponses tirées de vos propres notes, avec des sources numérotées à ouvrir."),
  ("TÂCHES ET RAPPELS", ["Des tâches", "à la voix."], "L'IA repère les tâches et les dates dans une note. Un geste et le rappel est créé."),
  ("NOTES DE RÉUNION", ["Réunions,", "résumées."], "Résumé, points clés et actions à partir de la transcription d'une réunion."),
  ("PRIVÉ PAR CONCEPTION", ["Vos notes.", "À vous seul."], "Les notes sont stockées chiffrées. Les notes protégées ne quittent jamais le téléphone en clair."),
  ("TOUTES VOS NOTES", ["Tout", "au même endroit."], "Notes vocales, listes et #tags, en thème clair ou sombre."),
 ],
 "pt": [
  ("VOZ EM TEXTO", ["Fale.", "Virou texto."], "Diga sua ideia em voz alta e receba um texto limpo e editável em segundos."),
  ("FUNCIONA OFFLINE", ["Funciona no", "modo avião."], "Baixe os modelos uma vez: reconhecimento de voz e IA rodam direto no celular."),
  ("À MÃO", ["Escreva.", "Desenhe."], "Escreva à mão, desenhe e destaque com caneta stylus ou com o dedo, direto nas notas."),
  ("PERGUNTE ÀS NOTAS", ["Pergunte às", "suas notas."], "Respostas tiradas das suas próprias notas, com fontes numeradas para abrir."),
  ("TAREFAS E LEMBRETES", ["Tarefas a partir", "da sua voz."], "A IA encontra tarefas e datas na nota. Um toque cria o lembrete."),
  ("NOTAS DE REUNIÃO", ["Reuniões,", "resumidas."], "Resumo, pontos principais e tarefas a partir da transcrição da reunião."),
  ("PRIVADO POR PADRÃO", ["Suas notas.", "Só suas."], "As notas ficam criptografadas. As protegidas nunca saem do celular sem criptografia."),
  ("TODAS AS NOTAS", ["Tudo", "em um só lugar."], "Notas de voz, checklists e #tags, no tema claro ou escuro."),
 ],
 "ja": [
  ("音声をテキストに", ["話すだけで、", "もう文字に。"], "思いついたことを声に出すだけで、数秒で編集できるきれいなテキストに。"),
  ("オフラインで動作", ["機内モードでも", "使えます。"], "モデルを一度ダウンロードすれば、音声認識もAIも端末の中で動きます。"),
  ("手書き", ["書く。", "描く。"], "スタイラスや指で、メモの中にそのまま手書き・スケッチ・マーカー。"),
  ("メモに質問", ["メモに", "聞いてみる。"], "自分のメモから答えを見つけ、番号付きの出典もすぐに開けます。"),
  ("タスクとリマインダー", ["声から", "タスクへ。"], "AIがメモの中のやることと日付を見つけ、ワンタップでリマインダーに。"),
  ("会議メモ", ["会議を", "ひと目で。"], "会議の文字起こしから、要約・要点・アクション項目を作成。"),
  ("プライバシー重視", ["あなたのメモは、", "あなただけのもの。"], "メモは暗号化して保存。保護したメモは暗号化されないまま端末の外に出ません。"),
  ("すべてのメモ", ["すべてを", "ひとつの場所に。"], "音声メモ、チェックリスト、#タグ。ライトでもダークでも。"),
 ],
 "zh": [
  ("语音转文字", ["开口说，", "就成文字。"], "把想法说出来，几秒钟就得到干净、可编辑的文字。"),
  ("离线可用", ["飞行模式", "也能用。"], "只需下载一次模型，语音识别和 AI 就直接在手机上运行。"),
  ("手写", ["写下来，", "画出来。"], "用触控笔或手指在笔记里直接手写、画草图、做标记。"),
  ("向笔记提问", ["问问你的", "笔记。"], "答案来自你自己的笔记，并附有可打开的编号出处。"),
  ("任务与提醒", ["说出来的", "待办事项。"], "AI 找出笔记中的待办和日期，点一下就能设置提醒。"),
  ("会议纪要", ["会议内容，", "一目了然。"], "从会议转写中生成摘要、要点和行动项。"),
  ("隐私优先", ["你的笔记，", "只属于你。"], "笔记加密存储。受保护的笔记绝不会以未加密的形式离开手机。"),
  ("全部笔记", ["所有内容，", "集中一处。"], "语音笔记、清单和 #标签，浅色或深色主题。"),
 ],
 "hi": [
  ("आवाज़ से टेक्स्ट", ["बोलिए।", "टेक्स्ट तैयार।"], "बोलकर विचार रखें और कुछ ही सेकंड में साफ़, एडिट करने लायक टेक्स्ट पाएँ।"),
  ("ऑफ़लाइन काम करता है", ["एयरप्लेन मोड में", "भी चलता है।"], "मॉडल एक बार डाउनलोड करें: फिर स्पीच रिकग्निशन और AI फ़ोन पर ही चलते हैं।"),
  ("हाथ से लिखें", ["लिखिए।", "बनाइए।"], "स्टाइलस या उँगली से नोट्स में ही हाथ से लिखें, स्केच बनाएँ और हाइलाइट करें।"),
  ("नोट्स से पूछें", ["अपने नोट्स से", "पूछिए।"], "जवाब आपके अपने नोट्स से, खोलने लायक क्रमांकित स्रोतों के साथ।"),
  ("काम और रिमाइंडर", ["आवाज़ से", "काम की सूची।"], "AI नोट में काम और तारीख़ें ढूँढता है। एक टैप में रिमाइंडर।"),
  ("मीटिंग नोट्स", ["मीटिंग का", "सार।"], "मीटिंग ट्रांसक्रिप्ट से सारांश, मुख्य बातें और ऐक्शन आइटम।"),
  ("प्राइवेसी पहले", ["आपके नोट्स।", "सिर्फ़ आपके।"], "नोट्स एन्क्रिप्टेड रहते हैं। सुरक्षित नोट्स बिना एन्क्रिप्शन फ़ोन से बाहर नहीं जाते।"),
  ("सभी नोट्स", ["सब कुछ", "एक जगह।"], "वॉइस नोट्स, चेकलिस्ट और #टैग, लाइट या डार्क थीम में।"),
 ],
 "ar": [
  ("من الصوت إلى النص", ["تحدّث.", "النص جاهز."], "قل فكرتك بصوت عالٍ واحصل خلال ثوانٍ على نص مرتّب قابل للتعديل."),
  ("يعمل دون إنترنت", ["يعمل حتى في", "وضع الطيران."], "نزّل النماذج مرة واحدة، ثم يعمل التعرّف على الكلام والذكاء الاصطناعي على هاتفك."),
  ("بخط اليد", ["اكتب.", "ارسم."], "اكتب بخط يدك وارسم وظلّل بالقلم أو بإصبعك، داخل ملاحظاتك مباشرةً."),
  ("اسأل ملاحظاتك", ["اسأل", "ملاحظاتك."], "إجابات من ملاحظاتك أنت، مع مصادر مرقّمة يمكنك فتحها."),
  ("مهام وتذكيرات", ["مهام", "من صوتك."], "يجد الذكاء الاصطناعي المهام والمواعيد في الملاحظة، ولمسة واحدة تضبط التذكير."),
  ("ملاحظات الاجتماعات", ["اجتماعاتك،", "في ملخص."], "ملخص ونقاط رئيسية ومهام من نص الاجتماع."),
  ("الخصوصية أولًا", ["ملاحظاتك.", "لك وحدك."], "تُحفظ الملاحظات مشفّرة، ولا تغادر الملاحظات المحمية هاتفك دون تشفير."),
  ("كل ملاحظاتك", ["كل شيء", "في مكان واحد."], "ملاحظات صوتية وقوائم و#وسوم، بالمظهر الفاتح أو الداكن."),
 ],
}

TABLET = {
 "en": [
  ("HANDWRITING", ["Your tablet,", "now a notebook."], "Write, sketch and highlight with a stylus: fountain pen, ballpoint, pencil, brush and highlighter."),
  ("PDF & PHOTOS", ["Write on", "PDFs and photos."], "Add lecture slides, a form or a photo and mark it up by hand. Share the result as a PDF."),
  ("RECORD WHILE YOU WRITE", ["Write and", "record at once."], "Record a lecture or a meeting as you take notes. Later, tap any ink to hear that moment."),
  ("ALL IN ONE PLACE", ["Ink and voice,", "side by side."], "Drawings, voice notes and text notes in one grid, pinned and tagged the way you like."),
  ("DAY OR NIGHT", ["Sketch ideas,", "day or night."], "Mind maps and sketches look just as good in the dark theme."),
 ],
 "ru": [
  ("РУКОПИСНЫЕ ЗАМЕТКИ", ["Планшет —", "ваш блокнот."], "Пишите, рисуйте и выделяйте стилусом: перо, ручка, карандаш, кисть и маркер."),
  ("PDF И ФОТО", ["Пометки прямо", "на PDF и фото."], "Добавьте слайды лекции, бланк или фото и пишите поверх. Готовое отправьте как PDF."),
  ("ЗАПИСЬ ВО ВРЕМЯ ЗАМЕТОК", ["Пишите", "и записывайте."], "Записывайте лекцию или встречу, пока конспектируете. Потом нажмите на строчку — услышите тот момент."),
  ("ВСЁ В ОДНОМ МЕСТЕ", ["Рукопись и голос —", "рядом."], "Рисунки, голосовые и текстовые заметки в одной сетке, с закреплением и #тегами."),
  ("ДНЁМ И НОЧЬЮ", ["Рисуйте идеи", "днём и ночью."], "Интеллект-карты и наброски так же хорошо смотрятся в тёмной теме."),
 ],
 "de": [
  ("HANDSCHRIFT", ["Dein Tablet,", "jetzt ein Notizbuch."], "Schreib, skizziere und markiere mit dem Stift: Füller, Kuli, Bleistift, Pinsel und Textmarker."),
  ("PDF & FOTOS", ["Schreib direkt", "auf PDFs und Fotos."], "Vorlesungsfolien, Formulare oder Fotos einfügen und von Hand markieren. Als PDF teilen."),
  ("AUFNEHMEN BEIM SCHREIBEN", ["Schreiben und", "aufnehmen."], "Nimm Vorlesung oder Meeting auf, während du mitschreibst. Später auf die Schrift tippen und den Moment hören."),
  ("ALLES AN EINEM ORT", ["Handschrift und Stimme,", "Seite an Seite."], "Zeichnungen, Sprach- und Textnotizen in einem Raster, angeheftet und mit #Tags."),
  ("TAG UND NACHT", ["Ideen skizzieren,", "Tag und Nacht."], "Mindmaps und Skizzen sehen auch im dunklen Design gut aus."),
 ],
 "es": [
  ("ESCRITURA A MANO", ["Tu tableta,", "ahora un cuaderno."], "Escribe, dibuja y resalta con lápiz óptico: pluma, bolígrafo, lápiz, pincel y marcador."),
  ("PDF Y FOTOS", ["Escribe sobre", "PDF y fotos."], "Añade diapositivas, un formulario o una foto y anótalos a mano. Comparte el resultado en PDF."),
  ("GRABA MIENTRAS ESCRIBES", ["Escribe y graba", "a la vez."], "Graba una clase o reunión mientras tomas notas. Después toca cualquier trazo para oír ese momento."),
  ("TODO EN UN LUGAR", ["Tinta y voz,", "juntas."], "Dibujos, notas de voz y de texto en una cuadrícula, fijadas y con #etiquetas."),
  ("DE DÍA O DE NOCHE", ["Bocetos,", "de día o de noche."], "Los mapas mentales y bocetos lucen igual de bien en el tema oscuro."),
 ],
 "fr": [
  ("ÉCRITURE MANUSCRITE", ["Votre tablette,", "devenue carnet."], "Écrivez, dessinez et surlignez au stylet : plume, stylo bille, crayon, pinceau et surligneur."),
  ("PDF ET PHOTOS", ["Écrivez sur", "PDF et photos."], "Ajoutez des diapos, un formulaire ou une photo et annotez à la main. Partagez en PDF."),
  ("ENREGISTREZ EN ÉCRIVANT", ["Écrivez et", "enregistrez."], "Enregistrez un cours ou une réunion pendant la prise de notes. Touchez ensuite l'encre pour réécouter ce moment."),
  ("TOUT AU MÊME ENDROIT", ["L'encre et la voix,", "côte à côte."], "Dessins, notes vocales et notes texte dans une grille, épinglées et avec #tags."),
  ("JOUR ET NUIT", ["Vos croquis,", "de jour comme de nuit."], "Cartes mentales et croquis sont tout aussi lisibles en thème sombre."),
 ],
 "pt": [
  ("ESCRITA À MÃO", ["Seu tablet,", "agora um caderno."], "Escreva, desenhe e destaque com a caneta: tinteiro, esferográfica, lápis, pincel e marca-texto."),
  ("PDF E FOTOS", ["Escreva em", "PDFs e fotos."], "Adicione slides, um formulário ou uma foto e anote à mão. Compartilhe como PDF."),
  ("GRAVE ENQUANTO ESCREVE", ["Escreva e grave", "ao mesmo tempo."], "Grave a aula ou reunião enquanto anota. Depois toque em qualquer traço para ouvir aquele momento."),
  ("TUDO EM UM SÓ LUGAR", ["Tinta e voz,", "lado a lado."], "Desenhos, notas de voz e de texto em uma grade, fixadas e com #tags."),
  ("DIA OU NOITE", ["Rascunhe ideias,", "dia ou noite."], "Mapas mentais e rascunhos ficam ótimos também no tema escuro."),
 ],
 "ja": [
  ("手書きノート", ["タブレットが、", "ノートになる。"], "スタイラスで書く・描く・マーカーを引く。万年筆、ボールペン、鉛筆、筆、蛍光ペン。"),
  ("PDFと写真", ["PDFや写真に", "直接書き込み。"], "講義スライドや書類、写真を追加して手書きで書き込み。PDFで共有できます。"),
  ("書きながら録音", ["書きながら、", "録音も。"], "講義や会議を録音しながらノートを取り、あとで文字をタップするとその瞬間を再生。"),
  ("ひとつの場所に", ["手書きと音声を、", "並べて。"], "手書き、音声メモ、テキストをひとつのグリッドに。ピン留めや #タグも。"),
  ("昼も夜も", ["アイデアを描こう、", "昼も夜も。"], "マインドマップやスケッチはダークテーマでも見やすく。"),
 ],
 "zh": [
  ("手写笔记", ["你的平板，", "就是笔记本。"], "用触控笔书写、画草图、做标记：钢笔、圆珠笔、铅笔、毛笔和荧光笔。"),
  ("PDF 与照片", ["直接在 PDF", "和照片上写。"], "添加课件、表格或照片，用手写批注，并以 PDF 分享。"),
  ("边写边录", ["边写", "边录音。"], "记笔记时同步录下课堂或会议，之后点一下笔迹就能回听那一刻。"),
  ("集中一处", ["手写与语音，", "并排呈现。"], "手绘、语音笔记和文字笔记同在一个网格中，可置顶，可加 #标签。"),
  ("白天黑夜", ["随时画出", "你的想法。"], "思维导图和草图在深色主题下同样清晰。"),
 ],
 "hi": [
  ("हस्तलिखित नोट्स", ["आपका टैबलेट,", "अब एक नोटबुक।"], "स्टाइलस से लिखें, स्केच बनाएँ और हाइलाइट करें: फ़ाउंटेन पेन, बॉलपॉइंट, पेंसिल, ब्रश और हाइलाइटर।"),
  ("PDF और फ़ोटो", ["PDF और फ़ोटो पर", "सीधे लिखें।"], "लेक्चर स्लाइड, फ़ॉर्म या फ़ोटो जोड़ें और हाथ से निशान लगाएँ। PDF के रूप में शेयर करें।"),
  ("लिखते हुए रिकॉर्ड", ["लिखिए और", "रिकॉर्ड कीजिए।"], "नोट्स लेते समय लेक्चर या मीटिंग रिकॉर्ड करें। बाद में किसी लिखावट पर टैप करके वह पल सुनें।"),
  ("सब एक जगह", ["लिखावट और आवाज़,", "साथ-साथ।"], "ड्रॉइंग, वॉइस नोट्स और टेक्स्ट नोट्स एक ग्रिड में, पिन और #टैग के साथ।"),
  ("दिन हो या रात", ["आइडिया स्केच करें,", "दिन हो या रात।"], "माइंड मैप और स्केच डार्क थीम में भी उतने ही साफ़ दिखते हैं।"),
 ],
 "ar": [
  ("ملاحظات بخط اليد", ["جهازك اللوحي", "صار دفترًا."], "اكتب وارسم وظلّل بالقلم: قلم حبر وجاف ورصاص وفرشاة وقلم تظليل."),
  ("PDF وصور", ["اكتب على", "ملفات PDF والصور."], "أضف شرائح محاضرة أو نموذجًا أو صورة وعلّق عليها بخط يدك، ثم شاركها PDF."),
  ("سجّل وأنت تكتب", ["اكتب", "وسجّل معًا."], "سجّل المحاضرة أو الاجتماع أثناء تدوينك، ثم المس أي خط لتسمع تلك اللحظة."),
  ("كل شيء في مكان واحد", ["الخط والصوت", "جنبًا إلى جنب."], "رسومات وملاحظات صوتية ونصية في شبكة واحدة، مع التثبيت و#الوسوم."),
  ("ليلًا ونهارًا", ["ارسم أفكارك", "ليلًا ونهارًا."], "الخرائط الذهنية والرسومات واضحة في المظهر الداكن أيضًا."),
 ],
}

FG = {
 "en": (["Voice and handwritten", "notes. Private AI."], "Speak or write by hand, get clean text and answers from your notes. Works offline.",
        ["Voice → text", "Handwriting", "Works offline"]),
 "ru": (["Голос и рукопись.", "Приватный ИИ."], "Говорите или пишите от руки, получайте текст и ответы из заметок. Без интернета.",
        ["Голос в текст", "От руки", "Без интернета"]),
 "de": (["Sprach- und Handnotizen.", "Private KI."], "Sprechen oder von Hand schreiben, sauberen Text und Antworten aus den Notizen erhalten. Auch offline.",
        ["Sprache → Text", "Handschrift", "Offline"]),
 "es": (["Notas de voz y a mano.", "IA privada."], "Habla o escribe a mano y obtén texto limpio y respuestas de tus notas. Sin internet.",
        ["Voz → texto", "A mano", "Sin internet"]),
 "fr": (["Notes vocales et manuscrites.", "IA privée."], "Parlez ou écrivez à la main, obtenez un texte propre et des réponses de vos notes. Hors ligne.",
        ["Voix → texte", "Manuscrit", "Hors ligne"]),
 "pt": (["Notas de voz e à mão.", "IA privada."], "Fale ou escreva à mão e receba texto limpo e respostas das suas notas. Offline.",
        ["Voz → texto", "À mão", "Offline"]),
 "ja": (["音声と手書きのメモ。", "プライベートなAI。"], "話しても手で書いても、きれいなテキストとメモからの答えに。オフラインでも。",
        ["音声 → テキスト", "手書き", "オフライン"]),
 "zh": (["语音与手写笔记，", "私密 AI。"], "说出来或手写下来，得到干净的文字和来自笔记的答案。离线可用。",
        ["语音 → 文字", "手写", "离线可用"]),
 "hi": (["आवाज़ और हाथ से लिखे नोट्स।", "प्राइवेट AI।"], "बोलें या हाथ से लिखें, साफ़ टेक्स्ट और अपने नोट्स से जवाब पाएँ। ऑफ़लाइन भी।",
        ["आवाज़ → टेक्स्ट", "हस्तलेख", "ऑफ़लाइन"]),
 "ar": (["ملاحظات صوتية وبخط اليد.", "ذكاء اصطناعي خاص."], "تحدّث أو اكتب بيدك، واحصل على نص مرتّب وإجابات من ملاحظاتك، حتى دون إنترنت.",
        ["صوت ← نص", "خط اليد", "دون إنترنت"]),
}

LANGS = ["en", "ru", "de", "es", "fr", "pt", "ja", "zh", "hi", "ar"]
# Google Play listing locale(s) each folder is uploaded to.
PLAY_LOCALES = {"en": ["en-US"], "ru": ["ru-RU"], "de": ["de-DE"], "es": ["es-ES"], "fr": ["fr-FR"],
                "pt": ["pt-BR"], "ja": ["ja-JP"], "zh": ["zh-CN"], "hi": ["hi-IN"], "ar": ["ar"]}
