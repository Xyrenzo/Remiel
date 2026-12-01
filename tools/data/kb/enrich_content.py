"""Sourced KB texts added by KB-ENRICH. Written by an AI assistant from the quoted sources on 2026-11-30;
published review status is recorded in data/manifests/kb.json.

D(id, kk, ru, en, quotes)             sentences appended to the record's existing description
F(id, field, kk, ru, en, quotes, ...) a stated field (scope="general": guidance for every place of its kind)
`quotes` is [(source_id, exact words from the cached page)]; the field's source_ids are the quoted sources.
Where sources disagree, the disputed figure is left out and the disagreement is recorded in `notes`.
"""

DESCRIPTIONS: dict[str, dict] = {}
FIELDS: list[dict] = []


def D(pid, kk, ru, en, quotes, notes=None):
    DESCRIPTIONS[pid] = {"text": {"kk": kk, "ru": ru, "en": en}, "quotes": quotes, "notes": notes}


def F(pid, field, kk, ru, en, quotes, confidence="medium", as_of=None, notes=None, scope=None):
    FIELDS.append({"place": pid, "field": field, "text": {"kk": kk, "ru": ru, "en": en}, "quotes": quotes,
                   "confidence": confidence, "as_of": as_of, "notes": notes, "scope": scope})


# ---------------------------------------------------------------- sacred sites
D("beket-ata",
  "Wikipedia бойынша, Бекет Мырзағұлұлы (дәстүрлі түрде 1750–1813) — сопылық дін қайраткері, ағартушы және батыр, әулие ретінде қастерленеді. Аңыз бойынша, ол Шопан атаның басында түнеп, содан кейін Хиуаға оқуға аттанған. Маңғыстауда, Атырау өңірінде және Үстіртте мешіт-медреселер салдырған. Үстірттегі Оғыланды шатқалындағы жартастан қашап жасалған мешітте жерленген. Мешіт бес дөңгелектеу бөлмеден тұрады, михрабы және күмбезінде жарық түсетін саңылаулары бар; жанында бұлақтар мен құдықтар бар. Бұл — Қазақстандағы белгілі зиярат орындарының бірі.",
  "По Wikipedia, Бекет Мырзагулулы (условно 1750–1813) — суфийский религиозный деятель, просветитель и батыр, почитаемый как святой (аулие). По преданию, он провёл ночь у захоронения Шопан-ата, а затем отправился учиться в Хиву. Строил медресе и мечети на Мангышлаке, в Атырауском крае и на Устюрте. Похоронен в вырубленной в скале мечети в урочище Огланды на плато Устюрт. Мечеть состоит из пяти округлых в плане камер, в ней есть михрабная ниша и световые отверстия в куполе; рядом есть родники и колодцы. Это одно из известных мест паломничества в Казахстане.",
  "According to Wikipedia, Beket Myrzagululy (conventionally 1750–1813) was a Sufi religious figure, educator and warrior who is venerated as a saint. By tradition he spent a night at the grave of Shopan-Ata and then went to study in Khiva. He built madrasas and mosques on Mangyshlak, in the Atyrau area and on Ustyurt. He is buried in a rock-cut mosque in the Ogylandy tract on the Ustyurt plateau. The mosque has five rounded chambers, a mihrab niche and light openings in the dome; there are springs and wells nearby. It is one of the well-known pilgrimage places in Kazakhstan.",
  [("ru-beket", "более известный как Бекет-ата́ и Пир Бекет"),
   ("ru-beket", "Подземная мечеть Бекет-ата находится на плато Устюрт в урочище Огланды."),
   ("ru-beket", "Мечеть вырублена в скале, состоит из пяти округлых в плане камер, в крайней юго-западной устроена михрабная ниша."),
   ("ru-beket", "Рядом с мечетью есть родники и колодцы, которыми пользовался Бекет-ата."),
   ("ru-beket", "направил Бекета в Хиву, чтобы обучаться у знаменитого суфия Бакиржана-ходжи"),
   ("kk-beket-mosque", "Бекет Мырзағұлұлы (1750–1813) — әулие, халық батыры, абыз көреген, ағартушы, сәулетші.")],
  notes="Birth and death years are conventional (ru article). The mosque article's 'XVII century' dating contradicts them and is omitted.")

F("beket-ata", "access",
  "Wikipedia бойынша, 2010–2011 жылдары Ақтау жағынан автомобиль жолы салынды. Жолдың қазіргі жағдайы расталмаған.",
  "По Wikipedia, в 2010–2011 годах со стороны Актау была проложена автомобильная дорога. Её нынешнее состояние не подтверждено.",
  "According to Wikipedia, a motor road from the Aktau side was built in 2010–2011. Its present condition is not confirmed.",
  [("ru-beket-mosque", "В 2010—2011 годах была проложена автомобильная дорога со стороны Актау.")])

F("beket-ata", "accommodation",
  "weproject.media материалы бойынша, мешіт жанында зиярат етушілерге арналған қонақүй бар, ерлер мен әйелдерге бөлек түнейтін бөлмелер бар; бұл мейманхана емес, жол-жөнекей демалатын орын. Жұмыс шарттары мен бос орын расталмаған.",
  "По материалу weproject.media, при мечети есть гостевой дом для паломников с отдельными комнатами для ночлега мужчин и женщин; это не гостиница, а место отдыха в пути. Условия и наличие мест не подтверждены.",
  "According to weproject.media, the mosque has a pilgrims' guest house with separate overnight rooms for men and women; it is not a hotel but a place to rest on the way. Conditions and availability are not confirmed.",
  [("weproject-mosques", "При мечети есть гостевой дом"),
   ("weproject-mosques", "Есть отдельные комнаты для ночлега — мужская и женская. Это не гостиница")])

D("shopan-ata",
  "Wikipedia бойынша, Шопан ата — X–XIX ғасырлардың қорымы мен жер асты мешітінен тұратын ескерткіш кешен, Сенек ауылынан солтүстікке қарай орналасқан. Атауы аңыздағы малшылардың пірі, Қожа Ахмет Ясауидің шәкірті болған Шопан атамен байланыстырылады. Мешіт сай жиегіндегі жартастан қашалған; ортасындағы тік бұрышты зал (7,1×5,1 м) төбедегі диаметрі 1,2 м дөңгелек саңылау арқылы жарық алады. Саңылауға мата жолақтары мен арқар мүйіздері байланған сырық сүйелген. Қорымның оңтүстік-батыс бөлігінде X–XIII ғасырларға жататын ең көне құлпытастар сақталған. 1982 жылдан республикалық маңызы бар ескерткіш.",
  "По Wikipedia, Шопан-ата — культово-мемориальный памятник X–XIX веков с некрополем и подземной мечетью к северу от села Сенек. Название связывают с легендарным покровителем пастухов Шопаном-ата, учеником Ходжи Ахмеда Ясави. Мечеть выбита в приовражной скале; центральный прямоугольный зал (7,1×5,1 м) освещается через круглый световой люк в потолке диаметром 1,2 м. К люку прислонён шест с полосками ткани и рогами архаров. В юго-западной части некрополя сохранились самые древние надгробия X–XIII веков. С 1982 года это памятник истории и культуры республиканского значения.",
  "According to Wikipedia, Shopan-Ata is a monument of the 10th–19th centuries with a necropolis and an underground mosque north of Senek village. Its name is linked to the legendary patron of shepherds Shopan-Ata, a disciple of Khoja Ahmed Yasawi. The mosque is cut into a rock at a ravine; its central rectangular hall (7.1×5.1 m) is lit through a round skylight 1.2 m across. A wooden pole with strips of cloth and argali horns leans against the skylight. The oldest gravestones, of the 10th–13th centuries, are in the south-western part of the necropolis. It has been a monument of national significance since 1982.",
  [("ru-shopan", "культово-мемориальный памятник X—XIX веков в Каракиянском районе"),
   ("ru-shopan", "происходит от имени легендарного покровителя пастухов Шопана-ата, бывшего учеником туркестанского проповедника Ходжи Ахмеда Ясави"),
   ("ru-shopan", "Центральное положение в мечети занимает прямоугольный зал размерами 7,1×5,1 м."),
   ("ru-shopan", "через круглый световой люк в потолке диаметром 1,2 м"),
   ("ru-shopan", "древние надгробные памятники огузо-кипчакских племён, обитавших на территории Мангышлака в X—XIII вв."),
   ("kk-shopan", "Мешіттің кіреберісінен сәл төменірек тұщы су құдығы бар.")],
  notes="Distance from Senek differs between sources (21 km ru, 25 km kk) and is omitted.")

F("shopan-ata", "water",
  "Қазақша Wikipedia бойынша, мешіттің кіреберісінен сәл төмен тұщы су құдығы бар. Қазір суы бар-жоғы және ішуге жарамдылығы расталмаған.",
  "По казахской Wikipedia, чуть ниже входа в мечеть есть колодец с пресной водой. Есть ли вода сейчас и пригодна ли она для питья, не подтверждено.",
  "According to the Kazakh Wikipedia, there is a freshwater well just below the entrance to the mosque. Whether it holds water now and whether the water is safe to drink is not confirmed.",
  [("kk-shopan", "Мешіттің кіреберісінен сәл төменірек тұщы су құдығы бар.")], confidence="low")

D("karaman-ata",
  "Wikipedia бойынша, Қараман ата — Маңғыстаудағы ең ерте жерлеу-ғибадат кешендерінің бірі, аңыздағы сопы Қараман атаның есімімен аталады. Қорымның аумағы 7,2 га; онда қазақ және түрікмен ескерткіштері, құлпытастар мен сағанатамдар бар. Жер асты мешіті мергельді төбенің баурайына ойылған, үш негізгі бөлмесі бар, намаз залының төбесін бағандар тіреп тұр, жарық екі дөңгелек саңылаудан түседі. Аңыз бойынша, Қараман ата — сопы Шопан атаның туысы. Мешіт пен қорымға зиярат ету бүгінге дейін жалғасып келеді.",
  "По Wikipedia, Караман-Ата — один из наиболее ранних погребально-культовых комплексов Мангышлака, названный по имени легендарного суфия. Площадь некрополя 7,2 га; здесь есть казахские и туркменские памятники, стелы-кулпытасы и мавзолеи-саганатамы. Подземная мечеть вырублена в склоне мергелистого холма и имеет три основных помещения; потолок молитвенного зала поддерживают колонны, свет идёт через два круглых проёма. По преданиям, Караман-ата — родственник суфия Шопана-ата. Паломничество к некрополю и мечети продолжается и сегодня.",
  "According to Wikipedia, Karaman-Ata is one of the earliest burial and worship complexes on Mangyshlak, named after a legendary Sufi. The necropolis covers 7.2 ha and holds Kazakh and Turkmen monuments, carved stelae and mausoleums. The underground mosque is cut into the slope of a marl hill and has three main rooms; columns support the ceiling of the prayer hall, which is lit by two round openings. By legend Karaman-Ata was a relative of the Sufi Shopan-Ata. Pilgrimage to the necropolis and mosque continues today.",
  [("ru-karaman", "один из наиболее ранних погребально-культовых комплексов на полуострове Мангышлак"),
   ("ru-karaman", "Общая площадь некрополя составляет 7,2 га"),
   ("ru-karaman", "Подземная мечеть вырублена в пологом склоне мергелистого холма."),
   ("ru-karaman", "Паломничество к некрополю и мечети не прекращается и по сей день.")],
  notes="Dating differs between sources (earliest graves VIII-IX c. in ru, XIII-XIX c. in kk) and is omitted.")

D("sultan-epe",
  "Wikipedia бойынша, Сұлтан епе (Сұлтан үпі) — Түпқараған ауданындағы X–XIX ғасырлардың қорымы мен жер асты мешіті, Форт-Шевченкодан солтүстік-шығысқа қарай орналасқан. Аңыздарда Сұлтан епе сопы Хакім атаның кенже ұлы ретінде айтылады. Ол теңізде апатқа ұшырағандардың қамқоршысы ретінде ерекше қастерленеді.",
  "По Wikipedia, Султан-эпе (Султан-упи) — памятник X–XIX веков с некрополем и подземной мечетью в Тупкараганском районе, к северо-востоку от Форт-Шевченко. В преданиях Султан-эпе — младший сын суфийского наставника Хакима-ата. Его особо почитают как покровителя людей, терпящих бедствие на море.",
  "According to Wikipedia, Sultan-Epe (Sultan-Upi) is a monument of the 10th–19th centuries with a necropolis and an underground mosque in Tupkaragan District, north-east of Fort-Shevchenko. In legend Sultan-Epe is the youngest son of the Sufi teacher Khakim-Ata. He is especially venerated as a protector of people in distress at sea.",
  [("ru-sultan", "культово-мемориальный памятник X—XIX веков в Тупкараганском районе"),
   ("ru-sultan", "был младшим из трёх сыновей суфийского наставника Гакима-аты"),
   ("ru-sultan", "объясняет особое почитание Султан-Эпе как покровителя людей, терпящих бедствие на море")])

D("shakpak-ata",
  "Қазақша Wikipedia бойынша, Шақпақ ата мешіті — жартастан қашап салынған, республикалық маңызы бар діни сәулет ескерткіші; Таушық ауылынан батысқа қарай орналасқан. Зерттеушілер оны әртүрлі мерзімдейді: Г. Медоев — IX–X ғасырлар, С. Әжіғали — XII–XIII ғасырлар. Орталық намаз залының (5,0×4,5 м) төрт бұрышында қашалған дөңгелек бағандар бар, екі жағында бөлмелер, бірінде михраб ойылған. Кіреберіс қабырғалары жануарлар, қару-жарақ, салт аттылар бейнелерімен және жазулармен безендірілген. Мешіт айналасындағы қорымда X–XIX ғасырлардың ескерткіштері бар.",
  "По казахской Wikipedia, Шакпак-Ата — вырубленная в скале мечеть, памятник религиозной архитектуры республиканского значения к западу от села Таушик. Исследователи датируют её по-разному: Г. Медоев — IX–X веками, С. Ажигали — XII–XIII веками. В центральном молитвенном зале (5,0×4,5 м) по углам высечены круглые колонны, по бокам расположены помещения, в одном из них — михраб. Входную часть украшают изображения животных, оружия, всадников и надписи. В окружающем некрополе есть памятники X–XIX веков.",
  "According to the Kazakh Wikipedia, Shakpak-Ata is a rock-cut mosque, a monument of religious architecture of national significance, west of Taushyk village. Researchers date it differently: G. Medoyev to the 9th–10th centuries, S. Azhigali to the 12th–13th. Round columns are carved at the corners of the central prayer hall (5.0×4.5 m), with rooms on both sides, one of them with a mihrab. The entrance is decorated with images of animals, weapons and horsemen, and with inscriptions. The surrounding necropolis has monuments of the 10th–19th centuries.",
  [("kk-shakpak", "Жартастан қашап салынған Шақпақ ата мешітінің құрылысын зерттеуші ғалымдар Г.Ц. Медоев 9-10 ғасырларға, ал С. Әжіғалиев 12-13 ғасырлардағы сәулет өнері ескерткішіне жатқызады."),
   ("kk-shakpak", "Орталық намаз оқитын бөлме залының (5,0х4,5 м) төрт бұрышынан жұмыр бағаналар қашалып"),
   ("kk-shakpak", "жануарлар, қару-жарақ, салт атты адам суреттері, жазулар"),
   ("kk-shakpak", "10 — 19 ғасырлар аралығында іргесі қаланған сағанатам, құлпытас")])

D("masat-ata",
  "Wikipedia бойынша, Масат ата — қорым және жартылай жер асты бір бөлмелі мешіт, республикалық маңызы бар ескерткіштердің мемлекеттік тізіміне енген. Аңыз бойынша, қорым қалмақ шапқыншылығы кезінде Мешхедтен келген Масат есімді әулиемен байланысты. Ескерткіштер шамамен XIV–XVIII ғасырларды қамтиды, кейінгі қазақ құлпытастары да бар; қорымда 526 ескерткіш есепке алынған. Құрылысқа әктас қолданылған.",
  "По Wikipedia, Масат-ата — некрополь с полуподземной однокамерной мечетью, включённый в государственный список памятников республиканского значения. По легенде, некрополь связан со святым Масатом, прибывшим из Мешхеда во времена нашествия калмыков. Ранние памятники относятся примерно к XIV–XVIII векам, есть и более поздние казахские надгробия; в некрополе учтено 526 памятников. При строительстве использовали известняк.",
  "According to Wikipedia, Masat-Ata is a necropolis with a semi-underground single-chamber mosque, included in the state list of monuments of national significance. By legend it is linked to a saint named Masat who came from Mashhad at the time of the Kalmyk invasion. The earlier monuments date from about the 14th–18th centuries and there are also later Kazakh gravestones; 526 monuments have been recorded. Limestone was used in construction.",
  [("ru-masat", "Включен в государственный список памятников истории и культуры Казахстана республиканского значения."),
   ("ru-masat", "прибывшим в эти места из Мешхеда во времена нашествия калмыков"),
   ("ru-masat", "Первая группа памятников (XIV—XVIII века)"),
   ("kk-masat", "қорымынан 526 бірлік ескерткіштер есепке алынған")],
  notes="Distance and bearing from Ushtagan differ between ru and kk articles and are omitted.")

# ---------------------------------------------------------------- nature
D("bozzhyra",
  "Қазақша Wikipedia бойынша, шатқал Қарақия ауданында, Ақтаудан шамамен 300 км жерде орналасқан. Үстірттің бұл бөлігі — әктасты шөл ландшафты, жартастардың биіктігі 250 м-ге дейін жетеді. Мұнда ежелгі Тетис мұхитының іздері — тасқа айналған қабыршақтар, теңіз кірпілері, белемниттер және акула тістері кездеседі. Шатқалда палеолиттен ерте орта ғасырға дейінгі археологиялық ескерткіштер шоғырланған. Ол «Жабайұшқан» мемлекеттік табиғи қаумалының құрамына кіреді.",
  "По казахской Wikipedia, урочище находится в Каракиянском районе, примерно в 300 км от Актау. Эта часть Устюрта — известняковый пустынный ландшафт со скалами высотой до 250 м. Здесь находят следы древнего океана Тетис: окаменевшие раковины, морских ежей, белемнитов и зубы акул. В урочище сосредоточены археологические памятники от палеолита до раннего средневековья. Оно входит в государственный природный заказник «Жабайушкан».",
  "According to the Kazakh Wikipedia, the tract lies in Karakiya District, about 300 km from Aktau. This part of Ustyurt is a limestone desert landscape with cliffs up to 250 m high. Traces of the ancient Tethys Ocean are found here: fossil shells, sea urchins, belemnites and shark teeth. Archaeological sites from the Palaeolithic to the early Middle Ages are concentrated in the tract. It is part of the Zhabaiushkan state nature sanctuary.",
  [("kk-bozzhyra", "Маңғыстау облысының орталығы Ақтау қаласынан 300 километр жерде, Қарақия ауданы аумағында орналасқан."),
   ("kk-bozzhyra", "биіктігі 250 метрге жететін таңбалы тастардан тұрады"),
   ("kk-bozzhyra", "акуланың тісін де табуға болады"),
   ("kk-bozzhyra", "палеолиттен бастап ерте орта ғасырға дейінгі кезеңге жататын археологиялық ескерткіштер шоғырланған"),
   ("kk-bozzhyra", "Жабайұшқан мемлекеттік табиғи қаумалының бір бөлігі саналады")])

D("tuzbair",
  "Қазақша Wikipedia бойынша, Тұзбайыр — Ақтау жотасы Батыс Үстіртпен шектесетін тұстағы тұзды алап. Ол ендік бағытта 20–22 км-ге созылып жатыр, ең енді жері 5–6 км. Ақтау жотасы жағындағы жағасы жарқабақты. Көктем мен күзде жауын-шашыннан суға толады, ал жылдың қалған кезінде табанында ас тұзының қабаты жатады. Сор Маңғыстау ауданында орналасқан.",
  "По казахской Wikipedia, Тузбаир — соляная котловина там, где хребет Актау примыкает к Западному Устюрту. Она вытянута в широтном направлении на 20–22 км, наибольшая ширина — 5–6 км. Берег со стороны хребта Актау обрывистый. Весной и осенью котловину заполняет дождевая вода, а в остальное время на дне лежит слой поваренной соли. Находится в Мангистауском районе.",
  "According to the Kazakh Wikipedia, Tuzbair is a salt basin where the Aktau ridge meets Western Ustyurt. It stretches 20–22 km from east to west and is up to 5–6 km wide. The shore on the side of the Aktau ridge is cliffed. In spring and autumn rainwater fills it, and for the rest of the year a layer of table salt covers the bed. It is in Mangystau District.",
  [("kk-tuzbair", "Тұзбайыр – Ақтау жотасының Батыс Үстіртпен шектесетін тұсындағы тұзды көл."),
   ("kk-tuzbair", "ұзындығы 20 – 22 км, енді жері 5 – 6 км"),
   ("kk-tuzbair", "Көктемгі және күзгі жауын-шашын кезінде көл суға толады.")])

D("sherkala",
  "Wikipedia бойынша, Шерқала — Ақтаудан солтүстік-шығысқа қарай шамамен 94 км, Шетпе ауылынан 18 км жердегі оқшау тау, белгілі туристік нысан. Атауы парсы тілінен «арыстан қамалы» деп аударылады: тау бір қырынан ақ киіз үйге, екінші қырынан ұйықтап жатқан арыстанға ұқсайды деседі. Әктасты беткейлері тік жарлы, көптеген үңгірлері бар, айналасында шар тәрізді конкрециялар шашылып жатыр. Жақын жерде Ақмыш бұлағы мен өзені бар жасыл алқап және керуен жолындағы ежелгі қоныс орны орналасқан. Халық сенімінде тауды айналып шықпас бұрын тілеген тілек орындалады.",
  "По Wikipedia, Шеркала — одиноко стоящая гора примерно в 94 км к северо-востоку от Актау и в 18 км от села Шетпе, популярный туристический объект. Название переводят с персидского как «крепость льва»: считается, что с одной стороны гора похожа на белую юрту, а с другой — на спящего льва. Известняковые склоны отвесны, в горе много пещер, вокруг лежат шарообразные валуны-конкреции. Неподалёку есть зелёный оазис с родником и ручьём Акмыш и место древнего поселения на караванном пути. По народному поверью, сбудется желание, загаданное перед обходом горы.",
  "According to Wikipedia, Sherkala is a solitary mountain about 94 km north-east of Aktau and 18 km from Shetpe village, a popular tourist sight. Its name is translated from Persian as “lion fortress”: from one side it is said to look like a white yurt and from the other like a sleeping lion. The limestone slopes are sheer, the mountain has many caves, and ball-shaped boulders (concretions) lie around it. Nearby are a green oasis with the Akmysh spring and stream and the site of an ancient settlement on a caravan route. By popular belief, a wish made before walking around the mountain comes true.",
  [("ru-sherkala", "одиноко стоящая гора примерно в 94 км на северо-восток от города Актау, в 18 км от села Шетпе"),
   ("ru-sherkala", "что означает «Крепость льва» или «Львиная крепость»"),
   ("ru-sherkala", "Известняковые склоны горы отвесны и только к вершине становятся пологими"),
   ("ru-sherkala", "Недалеко от Шеркалы зелёный оазис — родник и ручей Акмыш."),
   ("ru-sherkala", "желание, загаданное прежде чем обойти кругом Шеркалы, обязательно сбудется")],
  notes="The kk article titled 'Шерқала (тау)' describes a different, long ridge and is not used.")

F("sherkala", "water",
  "Wikipedia бойынша, Шерқаладан алыс емес жерде Ақмыш бұлағы мен өзені бар оазис бар. Судың қазір бар-жоғы және ішуге жарамдылығы расталмаған.",
  "По Wikipedia, недалеко от Шеркалы есть оазис с родником и ручьём Акмыш. Есть ли там вода сейчас и пригодна ли она для питья, не подтверждено.",
  "According to Wikipedia, there is an oasis with the Akmysh spring and stream not far from Sherkala. Whether there is water now and whether it is safe to drink is not confirmed.",
  [("ru-sherkala", "Недалеко от Шеркалы зелёный оазис — родник и ручей Акмыш.")], confidence="low")

D("torysh",
  "Wikipedia бойынша, Торыш («Шарлар алқабы») — Таушық ауылынан шығысқа қарай, Батыс Қаратау жотасының батыс шетіндегі шатқал; Шетпе мен Шерқала да осы өңірде. Жер бетінде диаметрі 10–15 см-ден 4 м-ге дейінгі шар тәрізді тастар — конкрециялар жатыр. Олар ежелгі Тетис мұхитының түбінде пайда болған: минералдар ұсақ бөлшектердің айналасына қабат-қабат шөгіп, кейін айналасындағы жыныс үгілген. Тастардың түсі мен беті әртүрлі: кейбірі тегіс, кейбірі жарылған.",
  "По Wikipedia, Торыш («долина шаров») — урочище на западной оконечности хребта Западный Каратау, к востоку от села Таушик; в этом же районе Шетпе и Шеркала. На поверхности лежат шарообразные камни-конкреции диаметром от 10–15 см до 4 м. Они образовались на дне древнего океана Тетис: минералы слоями нарастали вокруг мелких частиц, а затем окружающая порода разрушилась. Камни различаются цветом и поверхностью: одни гладкие, другие с трещинами.",
  "According to Wikipedia, Torysh (the “Valley of Balls”) is a tract at the western end of the Western Karatau ridge, east of Taushyk village; Shetpe and Sherkala are in the same area. Ball-shaped stones (concretions) from 10–15 cm to 4 m across lie on the surface. They formed on the floor of the ancient Tethys Ocean: minerals built up in layers around small particles, and the surrounding rock later eroded away. The boulders differ in colour and surface: some are smooth, others cracked.",
  [("ru-torysh", "на западной оконечности хребта Западный Каратау"),
   ("ru-torysh", "конкреций шаровидной формы диаметром от 10–15 см до 4 метров"),
   ("ru-torysh", "образовались на дне древнего океана Тетис"),
   ("en-torysh", "The resultant rocks are formed of onion-like layers."),
   ("en-torysh", "some exhibiting cracks and weathering marks, while others being completely smooth")],
  notes="Age of the concretions differs (40-60 Ma ru, 120-180 Ma en) and is omitted, as is the ru distance from Aktau.")

D("karagiye",
  "Wikipedia бойынша, Қарақия (Батыр) ойысы Каспийдің шығыс жағалауына жақын, Ақтаудан шамамен 50 км жерде жатыр. Бұл — Қазақстандағы ең терең құрғақ ойыс және Азиядағы ең терең ойыстардың бірі: теңіз деңгейінен 132 м төмен. Ұзындығы 85 км, ені 25 км-ге дейін, шеттерінде жарқабақтар мен терең сайлар бар. Оның пайда болуы тұзды жыныстардың шайылуымен және карстық үдерістермен байланыстырылады. Ойыс түбінде деңгейі өзгеріп тұратын Батыр көлі бар; ол кепкенде түбі сорға айналады.",
  "По Wikipedia, впадина Карагие (Батыр) лежит у восточного побережья Каспия, примерно в 50 км от Актау. Это самая глубокая сухая впадина Казахстана и одна из наиболее глубоких в Азии: 132 м ниже уровня моря. Её длина 85 км, ширина до 25 км, по краям — обрывы, уступы и глубокие овраги. Образование связывают с выщелачиванием солёных пород и карстовыми процессами. На дне лежит озеро Батыр с изменчивым уровнем; когда оно пересыхает, дно покрывается солончаками.",
  "According to Wikipedia, the Karagiye (Batyr) Depression lies near the eastern Caspian shore, about 50 km from Aktau. It is the deepest dry depression in Kazakhstan and one of the deepest in Asia: 132 m below sea level. It is 85 km long and up to 25 km wide, with cliffs, scarps and deep ravines along its edges. It is thought to have formed through the leaching of salty rocks and karst processes. Lake Batyr, whose level varies, lies on the floor; when it dries up, salt flats cover the bottom.",
  [("ru-karagiye", "примерно в 50 км от города Актау. Самая глубокая сухая впадина в Казахстане и одна из наиболее глубоких в Азии (132 м ниже уровня моря)."),
   ("ru-karagiye", "Длина впадины составляет 85 км, ширина — до 25 км."),
   ("ru-karagiye", "На дне впадины находится озеро Батыр")],
  notes="en.wikipedia gives 134 m at the lowest point; the figure shared with the OSM label (132 m) is kept.")

D("karynzharyk",
  "Wikipedia бойынша, Қарынжарық — Маңғыстау түбегі мен Үстірт арасындағы шөлді ойыс. Ол Қарақия ауданында солтүстіктен оңтүстік-батысқа қарай 130–160 км-ге созылып жатыр, ені 24–40 км. Жерінде биіктігі 5–15 м құм төбелер, тұзды көлдер мен сорлар бар; жайылым ретінде пайдаланылады.",
  "По Wikipedia, Карынжарык — пустынная впадина между Мангышлакским полуостровом и Устюртом. Она тянется в Каракиянском районе с севера на юго-запад на 130–160 км при ширине 24–40 км. Здесь есть песчаные холмы высотой 5–15 м, солёные озёра и солончаки; местность используют как пастбище.",
  "According to Wikipedia, Karynzharyk is a desert depression between the Mangyshlak peninsula and Ustyurt. In Karakiya District it stretches 130–160 km from north to south-west and is 24–40 km wide. It has sand hills 5–15 m high, salt lakes and salt flats, and is used as pasture.",
  [("ru-karynzharyk", "пустынная впадина между Мангыстауским полуостровом и Устюртом"),
   ("ru-karynzharyk", "Растянулась с севера на юго-запад на 130—160 км, ширина 24—40 км."),
   ("ru-karynzharyk", "Песчаные холмы, образовавшиеся в результате размельчения основных пород, достигают 5—15 м в высоту.")])

D("ustyurt-plateau",
  "Wikipedia бойынша, Үстірт — Орталық Азияның батысындағы (Қазақстан, Түрікменстан, Өзбекстан) шөлді үстірт, Маңғыстау мен Арал теңізі аралығында жатыр. Ауданы шамамен 200 мың км². Негізінен сазды жусанды шөл. Атауы түркі тіліндегі «үст» (жоғарғы жақ) сөзінен шыққан.",
  "По Wikipedia, Устюрт — пустыня и плато на западе Средней Азии (Казахстан, Туркменистан и Узбекистан) между Мангышлаком и Аральским морем. Площадь — около 200 тысяч км². Основной ландшафт — глинистая полынная пустыня. Название восходит к тюркскому üst — «верхняя сторона».",
  "According to Wikipedia, Ustyurt is a desert plateau in western Central Asia (Kazakhstan, Turkmenistan and Uzbekistan) between Mangyshlak and the Aral Sea. Its area is about 200,000 km². The main landscape is clay wormwood desert. The name comes from the Turkic üst, “upper side”.",
  [("ru-ustyurt", "пустыня и одноимённое плато на западе Средней Азии"),
   ("ru-ustyurt", "Площадь около 200 тысяч км²."),
   ("ru-ustyurt", "Название восходит к тюрк. üst")])

D("tyub-karagan-cape",
  "Wikipedia бойынша, Түпқараған — Маңғыстау түбегіндегі мүйіс. Ежелде мүйіс арқылы Хиуадан Русьге баратын жол өткен: Хиуаға дейін түйемен құрлықпен, Еділ сағасына дейін теңізбен қатынаған. 1716 жылы мұнда орыс бекінісі салынып, 1717 жылы тастап кетілген. Түбекте палеолит ескерткіштері табылған.",
  "По Wikipedia, Тюб-Караган — мыс на полуострове Мангышлак. В древности через него шёл путь из Хивы на Русь: до Хивы — по суше на верблюдах, до устья Волги — морем. В 1716 году на мысу построили русскую крепость, оставленную в 1717 году. На полуострове найдены памятники палеолита.",
  "According to Wikipedia, Tyub-Karagan is a cape on the Mangyshlak peninsula. In the past a route from Khiva to Rus passed through it: overland by camel to Khiva and by sea to the Volga delta. A Russian fort was built on the cape in 1716 and abandoned in 1717. Palaeolithic sites have been found on the peninsula.",
  [("ru-tyub-karagan", "мыс на полуострове Мангышлак на восточном берегу Каспийского моря"),
   ("ru-tyub-karagan", "от мыса к Хиве шло сухопутное сообщение на верблюдах, а от мыса к устью Волги морское"),
   ("ru-tyub-karagan", "В 1716 году на мысу была построена одноименная русская крепость, которая была эвакуирована в 1717 году")])

D("otpan-tau",
  "Қазақша Wikipedia бойынша, Отпан тауында 2007 жылы ашылған «Отпан тау» тарихи-мәдени кешені орналасқан. Шыңға 362 баспалдақтан тұратын соқпақ апарады. Кешенде Адай ата монументі, Бекет атаға арналған Ақсарай мұражайы және Аналар ескерткіші бар. Мұнда наурыздың 13-нен 14-не қараған түні (Амал мерекесі) қасиетті алау жағылады.",
  "По казахской Wikipedia, на горе Отпан находится историко-культурный комплекс «Отпан тау», открытый в 2007 году. К вершине ведёт тропа из 362 ступеней. В комплексе есть монумент Адай-ата, музей «Аксарай», посвящённый Бекет-ата, и памятник матерям. В ночь с 13 на 14 марта (праздник Амал) здесь зажигают священный огонь.",
  "According to the Kazakh Wikipedia, Mount Otpan carries the “Otpan Tau” historical and cultural complex, opened in 2007. A path of 362 steps leads to the top. The complex includes the Adai-Ata monument, the Aksarai museum dedicated to Beket-Ata and a memorial to mothers. A sacred fire is lit here on the night of 13–14 March, the Amal holiday.",
  [("kk-otpan", "2007 жылы 25 қазанда тарихи-мәдени кешен салтанатты түрде ашылды."),
   ("kk-otpan", "362 баспалдақтан тұрады"),
   ("kk-otpan", "наурыздың 13-нен 14-не қараған түні")],
  notes="The summit height differs between sources (532 m / 556 m) and is omitted.")

D("kapamsay-viewpoint",
  "Wikipedia Маңғыстаудың көрікті жерлері арасында Қапамсайды борлы шатқал (каньон) деп атайды.",
  "Wikipedia называет Капамсай среди достопримечательностей Мангистау как меловой каньон.",
  "Wikipedia lists Kapamsay among the sights of Mangystau as a chalk canyon.",
  [("ru-region", "Капамсай — меловой каньон.")])

# ---------------------------------------------------------------- protected area, towns, museum
D("ustyurt-reserve",
  "Wikipedia бойынша, қорық 1984 жылы 12 шілдеде Қарақия ауданында 223,3 мың га аумақта Үстірттің шөл ландшафттарын, сирек жануарлар мен өсімдіктерді сақтау үшін құрылған. Аумағына Үстірттің батыс чинкінің бір бөлігі, үстірт жиегі және кең Кендірлісор ойпаты кіреді. Мұнда үстірт муфлоны, қарақұйрық, қарақал, мәлін және балшы аң (медоед) сияқты Қызыл кітапқа енген сирек жануарлар мекендейді. Ең биік нүктесі теңіз деңгейінен 340 м, ең төменгісі −52 м.",
  "По Wikipedia, заповедник создан 12 июля 1984 года в Каракиянском районе на площади 223,3 тысяч гектаров для охраны пустынных ландшафтов Устюрта, редких животных и растений. Он занимает часть западного чинка Устюрта, прибровочную полосу плато и обширное понижение Кендирлисор. Здесь обитают редкие краснокнижные животные: устюртский муфлон, джейран, каракал, манул и медоед. Самая высокая точка — +340 м над уровнем моря, самая низкая — −52 м.",
  "According to Wikipedia, the reserve was created on 12 July 1984 in Karakiya District, on 223,300 hectares, to protect the desert landscapes of Ustyurt and their rare animals and plants. It covers part of the western Ustyurt escarpment, a strip of the plateau edge and the wide Kendirlisor depression. Rare Red Book animals live here, including the Ustyurt mouflon, goitered gazelle, caracal, Pallas's cat and honey badger. Its highest point is 340 m above sea level and its lowest is 52 m below.",
  [("ru-ustyurt-reserve", "Создан в 1984 году на площади 223,3 тысяч гектаров"),
   ("ru-ustyurt-reserve", "Заповедник был создан 12 июля 1984 года."),
   ("ru-ustyurt-reserve", "Территория заповедника занимает часть западного чинка плато Устюрт"),
   ("ru-ustyurt-reserve", "устюртский муфлон , джейран, каракал, манул"),
   ("ru-ustyurt-reserve", "(+340 м над ур.м.), самая низкая — в северной части Кендерлисора (-52 м)")],
  notes="en.wikipedia places Sherkala and Torysh inside the reserve, which is wrong; it is not used.")

F("ustyurt-reserve", "contacts",
  "Қорықтың ресми сайты бойынша: мекенжайы — Маңғыстау облысы, Жаңаөзен қ., вокзал стансасы, 5Б ғимараты; телефондары +7 (72934) 76833, +7 (72934) 46006; пошта ystyurt-oopt@mail.ru. Бұл жедел қызмет емес.",
  "По официальному сайту заповедника: адрес — Мангистауская область, г. Жанаозен, станция вокзал, строение 5Б; телефоны +7 (72934) 76833, +7 (72934) 46006; почта ystyurt-oopt@mail.ru. Это не экстренная служба.",
  "From the reserve's official website: building 5B, Vokzal station, Zhanaozen, Mangystau Region; phones +7 (72934) 76833 and +7 (72934) 46006; e-mail ystyurt-oopt@mail.ru. This is not an emergency service.",
  [("ustirt-howto", "Мангистауская область, г. Жанаозен, станция вокзал строение 5Б"),
   ("ustirt-howto", "+7 (72934) 76833"), ("ustirt-howto", "+7 (72934) 46006"),
   ("ustirt-howto", "ystyurt-oopt@mail.ru")], confidence="high", as_of="2026-11-30",
  notes="The page also lists personal mobile numbers of managers; they are not copied.")

F("ustyurt-reserve", "price",
  "Қорықтың ресми сайтындағы 2026 жылғы тарифтер: аумақты санитарлық тазалау және абаттандыру қызметі — жеке адамға тәулігіне 865 теңге; кіру: мотоцикл мен квадроцикл — 1730 теңге, жеңіл автомобиль — 3027,5 теңге, 16 орынға дейінгі шағын автобус пен жүк көлігі — 10812,5 теңге; экскурсовод — 10 адамға дейінгі топқа тәулігіне 2162,5 теңге, инспектор-жолбасшы — 2595 теңге. Тарифтер айлық есептік көрсеткішке байланысты және өзгеруі мүмкін.",
  "Тарифы на 2026 год с официального сайта заповедника: санитарная очистка и благоустройство территории — 865 тенге с человека в сутки; въезд: мотоцикл или квадроцикл — 1730 тенге, легковой автомобиль — 3027,5 тенге, микроавтобус до 16 мест и грузовой автомобиль — 10812,5 тенге; экскурсовод — 2162,5 тенге в сутки на группу до 10 человек, инспектор-проводник — 2595 тенге. Тарифы привязаны к МРП и могут измениться.",
  "2026 tariffs from the reserve's official website: territory cleaning and upkeep, 865 tenge per person per day; entry: motorcycle or quad bike 1730 tenge, passenger car 3027.5 tenge, minibus up to 16 seats or truck 10812.5 tenge; excursion guide 2162.5 tenge per day for a group of up to 10, inspector-guide 2595 tenge. Tariffs are tied to the monthly calculation index and may change.",
  [("ustirt-tariffs", "Размеры тарифов за услуги на 2026 год"),
   ("ustirt-tariffs", "Услуги по санитарной очистке и благоустройству территорий для физических лиц из расчета на одного человека в сутки\n0,2\n865 тенге"),
   ("ustirt-tariffs", "За въезд легковых автомобилей\n0,7\n3027,5 тенге"),
   ("ustirt-tariffs", "За въезд микроавтобусов до 16 мест и грузовых автомобилей\n2,5\n10812,5 тенге"),
   ("ustirt-tariffs", "2) инспектора-проводник\n0,5\n0,6\n2162,5тенге\n2595 тенге")],
  confidence="high", as_of="2026-11-30")

F("ustyurt-reserve", "permit",
  "Қорықтың ресми сайты бойынша, туристік маршрутқа бару үшін көрсетілетін қызметтердің ақысы төленгеннен кейін қорық әкімшілігі рұқсат қағазын (пропуск) береді.",
  "По официальному сайту заповедника, после оплаты услуг за посещение туристического маршрута администрация заповедника выдаёт пропуск.",
  "According to the reserve's official website, after the services for visiting a tourist route are paid for, the reserve administration issues a pass.",
  [("ustirt-howto", "После оплаты за предоставляемые услуги администрация заповедника выдает пропуск.")],
  confidence="high", as_of="2026-11-30")

# Entry fees of the Kyzylsay regional nature park (the decree itself was not retrieved).
_FEE_KK = "Lada.kz хабарлауынша (облыс әкімдігіне сілтеме жасап; әкімдіктің 20.07.2026 ж. №112 қаулысы), 2026 жылғы 1 қыркүйектен «Қызылсай» табиғи паркінде туристік соқпақтарды пайдалану бір адамға тәулігіне 0,2 АЕК (2026 ж. 865 теңге), кемпинг пен шатыр лагері 0,1 АЕК (шамамен 433 теңге) тұрады; шетелдіктерге тариф екі есе. 6 жасқа дейінгі балалар тегін, 6–17 жастағыларға 50 % жеңілдік. Көлікпен кіру мен фото-бейнетүсірілім бөлек төленеді. Сапар алдында нақтылаңыз; қаулының өзі тексерілмеген."
_FEE_RU = "По сообщению Lada.kz (со ссылкой на областной акимат; постановление акимата № 112 от 20.07.2026), с 1 сентября 2026 года в природном парке «Кызылсай» использование туристических троп стоит 0,2 МРП (865 тенге в 2026 году) с человека в сутки, кемпинг или палаточный лагерь — 0,1 МРП (около 433 тенге); для иностранцев тариф двойной. Дети до 6 лет — бесплатно, 6–17 лет — скидка 50 %. Въезд транспорта и фото- и видеосъёмка оплачиваются отдельно. Уточните перед поездкой; сам текст постановления не проверен."
_FEE_EN = "According to Lada.kz (citing the regional akimat; akimat resolution No. 112 of 20.07.2026), from 1 September 2026 in the Kyzylsay nature park the use of tourist trails costs 0.2 MCI (865 tenge in 2026) per person per day and a campsite or tent camp 0.1 MCI (about 433 tenge); foreigners pay double. Children under 6 are free and ages 6–17 get 50 % off. Vehicle entry and photo and video shooting are charged separately. Check before travelling; the text of the resolution itself was not verified."
_FEE_QUOTES = [
    ("lada-fee-2026", "Новые тарифы утверждены постановлением акимата Мангистауской области №112 от 20 июля 2026 года."),
    ("lada-fee-2026", "Использование туристических троп будет стоить 0,2 МРП, или 865 теңге с человека в сутки."),
    ("lada-fee-2026", "Размещение в кемпингах, палаточных лагерях и на туристических базах обойдется в 0,1 МРП — около 433 теңге с человека в сутки."),
    ("lada-fee-2026", "Для иностранных граждан установлен тариф в размере двойной стоимости."),
    ("lada-fee-2026", "урочища Бозжыра, Тузбаир и Кызылкуп, а также гора Бокты"),
]
for _pid in ("bozzhyra", "tuzbair", "bokty-mountain", "kyzylkup"):
    F(_pid, "price", _FEE_KK, _FEE_RU, _FEE_EN, _FEE_QUOTES, confidence="medium", as_of="2026-09-01",
      notes="Media report citing the akimat; resolution text not retrieved.")

D("np-aktau",
  "Wikipedia бойынша, Ақтау («Ақ тау») — Каспий жағасындағы порт қала, Маңғыстау облысының орталығы. 1958 жылдан Маңғыстауда уран мен мұнай табылуына байланысты бос жерде салынды; 1964–1991 жылдары Тарас Шевченко құрметіне «Шевченко» деп аталды. Қалада табиғи ауыз су көзі жоқ, су тұщытылған теңіз суынан алынады. Уикигид бойынша, халықаралық әуежайы қаладан солтүстік-шығысқа қарай, ал пойыздар шамамен 20 км жердегі Маңғыстау стансасына келеді.",
  "По Wikipedia, Актау (буквально «белая гора») — портовый город на Каспии, центр Мангистауской области. Его строили с нуля с 1958 года после открытия на Мангышлаке урана и нефти; в 1964–1991 годах город назывался Шевченко в честь Тараса Шевченко. Естественных источников питьевой воды в Актау нет: город снабжают переработанной морской водой. По Викигиду, международный аэропорт находится к северо-востоку от города, а поезда приходят на станцию Мангышлак примерно в 20 км.",
  "According to Wikipedia, Aktau (“white mountain”) is a port city on the Caspian and the centre of Mangystau Region. It was built from scratch from 1958 after uranium and oil were found on Mangyshlak; from 1964 to 1991 it was called Shevchenko in honour of Taras Shevchenko. Aktau has no natural source of drinking water and is supplied with processed sea water. According to Wikivoyage, the international airport is north-east of the city and trains arrive at Mangyshlak station about 20 km away.",
  [("ru-aktau", "портовый город на западе Казахстана на берегу Каспийского моря, областной центр Мангистауской области"),
   ("ru-aktau", "В 1958 году на Меловой мыс прибыла первая автоколонна строителей"),
   ("ru-aktau", "Актау не имеет естественных источников питьевой воды"),
   ("ru-aktau-voyage", "Международный аэропорт Актау."),
   ("ru-aktau-voyage", "Поезда приходят на станцию Мангышлак."),
   ("ru-aktau-voyage", "расстояние — 20 км")])

D("np-zhanaozen",
  "Wikipedia бойынша, Жаңаөзен — Маңғыстау үстіртіндегі облыстық бағыныстағы қала, Ақтаудан оңтүстік-шығысқа қарай шамамен 150 км. Ол Өзен мұнай-газ кен орнын игеруге байланысты 1964 жылы пайда болды; 1993 жылға дейін Жаңа Өзен (орысша «Новый Узень») деп аталды. Қала экономикасының негізі — мұнай мен газ өндіру. Бұл жерден Солтүстік — Оңтүстік темір жолы басталады.",
  "По Wikipedia, Жанаозен — город областного подчинения на плато Мангышлак, примерно в 150 км к юго-востоку от Актау. Он основан в 1964 году в связи с освоением нефтегазового месторождения Узень; до 1993 года назывался Новый Узень. Основа экономики — добыча нефти и газа. Из города берёт начало железнодорожная линия Север — Юг.",
  "According to Wikipedia, Zhanaozen is a city of regional subordination on the Mangyshlak plateau, about 150 km south-east of Aktau. It was founded in 1964 with the development of the Uzen oil and gas field and was called Novy Uzen until 1993. Oil and gas production is the base of its economy. The North–South railway line starts here.",
  [("ru-zhanaozen", "Образован в 1964 году, расположен на плато Мангышлак (Мангистау)."),
   ("ru-zhanaozen", "Переименован в Жанаозен 7 октября 1993 года."),
   ("ru-zhanaozen", "Из города берёт начало железнодорожная линия Север — Юг."),
   ("kk-zhanaozen", "Ақтау қаласынан оңтүстік-шығысқа қарай 150 км жерде")])

D("np-shetpe",
  "Wikipedia бойынша, Шетпе — Маңғыстау ауданының орталығы, Ақтаудан солтүстік-шығысқа қарай шамамен 100 км, Батыс және Шығыс Қаратау жоталарының арасында орналасқан. Бейнеу — Жаңаөзен темір жолындағы станса бар. Атауы парсы тіліндегі «бұлақ» мағынасындағы сөзден шыққан деген пікір бар. Ауылдан батысқа қарай шамамен 4 км жерде Бекі кесенелер кешені бар, ауылда зерттеуші Серікбол Қондыбайға байланысты мифология мұражайы ашылған.",
  "По Wikipedia, Шетпе — центр Мангистауского района, примерно в 100 км к северо-востоку от Актау, между хребтами Западный и Восточный Каратау. Здесь есть железнодорожная станция на линии Бейнеу — Жанаозен. По одной из версий, название происходит от персидского слова «родник». Примерно в 4 км к западу находится мавзолейный комплекс Бекы, а в посёлке открыт музей мифологии, связанный с исследователем Серикболом Кондыбаем.",
  "According to Wikipedia, Shetpe is the centre of Mangystau District, about 100 km north-east of Aktau, between the Western and Eastern Karatau ridges. It has a station on the Beyneu–Zhanaozen railway. One view is that the name comes from a Persian word for “spring”. The Beki mausoleum complex is about 4 km to the west, and the village has a museum of mythology connected with the researcher Serikbol Kondybay.",
  [("ru-shetpe", "административный центр Мангистауского района"),
   ("ru-shetpe", "Железнодорожная станция на линии Бейнеу — Жанаозен."),
   ("ru-shetpe", "В четырёх километрах к западу расположен мавзолейный комплекс Бекы."),
   ("ru-shetpe", "музей мифологии, посвящённый уроженцу этих мест, исследователю Серикболу Кондыбаю"),
   ("kk-shetpe", "Батыс Қаратау мен Шығыс Қаратау жоталары арасында орналасқан"),
   ("kk-shetpe", "«қайнар көз, бұлақ» деген сөзінен пайда болған")],
  notes="Distance from Aktau differs (96 km kk, 108 km ru) and is rounded to about 100 km.")

D("np-beyneu",
  "Wikipedia бойынша, Бейнеу — Бейнеу ауданының орталығы. Ауыл 1960 жылы Мақат — Маңғышлақ темір жолын салу кезінде пайда болған. Жері — аздап толқынды жазық, тұрақты өзен-көлдері жоқ, климаты өте құрғақ.",
  "По Wikipedia, Бейнеу — центр Бейнеуского района. Село основано в 1960 году при строительстве железной дороги Макат — Мангышлак. Местность — слабоволнистая равнина без постоянных водотоков и водоёмов с крайне засушливым климатом.",
  "According to Wikipedia, Beyneu is the centre of Beyneu District. The village was founded in 1960 during the construction of the Makat–Mangyshlak railway. It stands on a gently rolling plain with no permanent streams or lakes and an extremely dry climate.",
  [("ru-beyneu", "административный центр Бейнеуского района"),
   ("ru-beyneu", "Село Бейнеу был основано в 1960 году во время строительства железной дороги Макат — Мангышлак."),
   ("ru-beyneu", "Постоянные водотоки и водоёмы отсутствуют.")])

D("np-fort-shevchenko",
  "Wikipedia бойынша, Форт-Шевченко — Түпқараған түбегіндегі қала, Түпқараған ауданының орталығы; жанында Каспийдегі Баутино порты бар. Орта ғасырларда мұнда Кетікқала айлағы болған. 1846 жылы осында Новопетровск бекінісі салынды, кейін ол Форт-Александровск деп аталды; 1850–1857 жылдары бекіністе украин ақыны Тарас Шевченко айдауда болды, 1939 жылдан қала соның есімімен аталады. Көрікті жерлері: Шевченконың мемориалдық мұражайы, өлкетану және этнографиялық мұражайлар, бекініс қалдықтары, армян шіркеуі.",
  "По Wikipedia, Форт-Шевченко — город на полуострове Тюб-Караган, центр Тупкараганского района; рядом порт Баутино на Каспии. В средние века здесь был портовый город Кетик-кала. В 1846 году сюда перенесли укрепление, названное Новопетровским, позже — Форт-Александровск; в 1850–1857 годах здесь отбывал ссылку украинский поэт Тарас Шевченко, и с 1939 года город носит его имя. Что посмотреть: мемориальный музей Шевченко, краеведческий и этнографический музеи, остатки крепости, армянскую часовню.",
  "According to Wikipedia, Fort-Shevchenko is a town on the Tyub-Karagan peninsula and the centre of Tupkaragan District, next to the Caspian port of Bautino. In the Middle Ages the port town of Ketik-Kala stood here. In 1846 a fort named Novo-Petrovskoye was moved here, later called Fort Alexandrovsky; the Ukrainian poet Taras Shevchenko served his exile here in 1850–1857, and the town has carried his name since 1939. Sights include the Shevchenko memorial museum, local history and ethnography museums, the remains of the fortress and an Armenian chapel.",
  [("ru-fort-shevchenko", "Административный центр Тупкараганского района Мангистауской области."),
   ("ru-fort-shevchenko", "Рядом находится порт Баутино на Каспийском море."),
   ("ru-fort-shevchenko", "В 1850—1857 годах здесь находился в ссылке украинский поэт Тарас Григорьевич Шевченко"),
   ("ru-fort-shevchenko", "В городе находятся мемориальный музей Шевченко; краеведческий, этнографический музеи. Сохранились остатки крепости"),
   ("ru-fort-shevchenko", "единственная в Казахстане армянская часовня")],
  notes="The 'only Armenian chapel in Kazakhstan' claim is not repeated.")

D("shevchenko-museum-fort-shevchenko",
  "Wikipedia бойынша, мұражай 1932 жылы ашылған және Маңғыстаудағы алғашқы мұражай болып саналады. Ол 1853 жылы бекініс комендантының жазғы резиденциясы ретінде салынған ғимаратта орналасқан. Экспозиция Тарас Шевченконың 1850–1857 жылдары Новопетровск бекінісіндегі өмірі мен шығармашылығы туралы баяндайды. Сол жерден ақын тұрған жертөлені, ол қазған құдықты және ескерткішін көруге болады.",
  "По Wikipedia, музей открыт в 1932 году и считается первым музеем на Мангышлаке. Он расположен в здании 1853 года, построенном как летняя резиденция коменданта крепости. Экспозиция рассказывает о жизни и творчестве Тараса Шевченко в 1850–1857 годах в Новопетровском укреплении. Здесь можно увидеть землянку поэта, вырытый им колодец и памятник.",
  "According to Wikipedia, the museum opened in 1932 and is considered the first museum on Mangyshlak. It occupies a building of 1853 built as the summer residence of the fort commandant. The exhibition covers Taras Shevchenko's life and work at the Novo-Petrovsky fort in 1850–1857. Visitors can see the poet's dugout, a well he dug and a monument to him.",
  [("ru-museum-shevchenko", "Музей был открыт 1932 году и является первым музеем, открытом на Мангышлаке."),
   ("ru-museum-shevchenko", "Здание музея построено как летняя резиденция коменданта в 1853 году."),
   ("ru-museum-shevchenko", "Можно в наши дни спуститься в землянку, где когда-то жил Тарас Григорьевич"),
   ("ru-museum-shevchenko", "Сохранился и колодец, вырытый Шевченко")])

# ---------------------------------------------------------------- new records' descriptions
D("airakty",
  "«Казахстанская правда» бойынша, Айрақты — Маңғыстау ауданындағы «Қамалдар аңғарының» басты көрікті жері: жел үгіткен қабырғалары бағаналы ғибадатханаға ұқсайтын үлкен тау; бұл жоталарды халық «Айрақты — Шоманай» деп атайды. Шыңына жабайы соқпақ апарады, тауда едәуір терең үңгір бар. 1851 жылы мұнда айдауда жүрген Тарас Шевченко болып, «Қамалдар аңғары» суреттер топтамасын салған.",
  "По «Казахстанской правде», гора Айракты — главная достопримечательность Долины замков в Мангистауском районе: крупная гора с обветренными стенами, напоминающая храм с колоннами; эти хребты называют «Айракты — Шоманай». На вершину ведёт дикая тропа, в горе есть довольно глубокая пещера. В 1851 году местность посетил отбывавший ссылку Тарас Шевченко и написал серию рисунков «Долина замков».",
  "According to Kazakhstanskaya Pravda, Mount Airakty is the main sight of the Valley of Castles in Mangystau District: a large mountain with weathered walls that resembles a temple with columns; the ridges are known as “Airakty–Shomanai”. A rough path leads to the top and there is a fairly deep cave in the mountain. In 1851 the exiled Taras Shevchenko visited the area and made a series of drawings called “Valley of Castles”.",
  [("kazpravda-airakty", "Главная достопримечательность Долины замков, также расположенной в Мангистауском районе, – гора Айракты."),
   ("kazpravda-airakty", "в народе эти хребты величают «Айракты – Шоманай»"),
   ("kazpravda-airakty", "На вершину ведет дикая тропка, в горе есть достаточно глубокая пещера."),
   ("kazpravda-airakty", "В 1851 году эту местность посетил украинский поэт Тарас Шевченко"),
   ("orexca-airakty", "Айракты, также известное как Жайракты или Шоманай")])

D("kyzylkup",
  "Lada.kz бойынша, Қызылкүп «Қызылсай» мемлекеттік өңірлік табиғи паркінің негізгі туристік нысандарының бірі.",
  "По Lada.kz, урочище Кызылкуп — один из основных туристических объектов государственного регионального природного парка «Кызылсай».",
  "According to Lada.kz, the Kyzylkup tract is one of the main tourist sites of the Kyzylsay state regional nature park.",
  [("lada-fee-2026", "урочища Бозжыра, Тузбаир и Кызылкуп")])

# ---------------------------------------------------------------- mosque rules (general, from muftyat.kz)
# The Spiritual Administration of Muslims of Kazakhstan (an official body) publishes rules of conduct for every
# mosque: confirmed rules a visitor of these mosques follows (ТЗ §6.1). Stored as `rules` with scope "general":
# no site-specific official rules were found, and the text says so.
_RULES = {
    "kk": "Қазақстан мұсылмандары діни басқармасы (muftyat.kz) жариялаған мешіттегі әдеп ережелері. Бұл барлық мешітке ортақ ережелер; осы нысанның жеке ресми ережелері ашық дереккөздерден табылмады. Таза киіммен келу, намаз оқитындар дәретпен келеді; денеге жабысатын не денені ашық қалдыратын киіммен келмеу; жағымсыз иіспен (пияз, сарымсақ, темекі) кірмеу; дауыс көтермеу; намаз оқып жатқан адамның алдын кесіп өтпеу.",
    "ru": "Правила поведения в мечети, опубликованные Духовным управлением мусульман Казахстана (muftyat.kz). Это общие правила для всех мечетей; отдельных официальных правил этого объекта в открытых источниках не найдено. Приходить в чистой одежде, молящимся — с омовением; не приходить в обтягивающей или открывающей тело одежде; не входить с неприятным запахом (лук, чеснок, табак); не повышать голос; не проходить перед молящимся.",
    "en": "Rules of conduct in a mosque published by the Spiritual Administration of Muslims of Kazakhstan (muftyat.kz). They apply to every mosque; no separate official rules for this site were found in open sources. Come in clean clothes, and those who pray after ablution; do not wear tight or revealing clothes; do not enter with a strong unpleasant smell (onion, garlic, tobacco); do not raise your voice; do not walk in front of a person who is praying.",
}
_RULES_QUOTES = [
    ("muftyat-etiquette", "келуші адам да дәретті болуына, киімінің таза болуына мән беруі қажет"),
    ("muftyat-etiquette", "мешітке денесіне тырысып тұратын, ашық-шашық киіммен келуге болмайды"),
    ("muftyat-etiquette", "өзгелердің құлшылығына кедергі келтірмес үшін дауыс көтеріп сөйлеуге тыйым салынады"),
    ("muftyat-etiquette-2", "Намаз оқып жатқан адамның алдын кесіп өтпеу"),
    ("muftyat-etiquette-2", "Мешітке жағымсыз иіспен кірмеу керек."),
]
MOSQUE_SITES = ("shopan-ata", "karaman-ata", "shakpak-ata", "sultan-epe", "masat-ata", "makhtum-baba",
                "rock-mosques-unesco-series", "beket-ata")
for _pid in MOSQUE_SITES:
    F(_pid, "rules", _RULES["kk"], _RULES["ru"], _RULES["en"], _RULES_QUOTES, scope="general",
      notes="General rules of conduct in mosques published by an official body (muftyat.kz); "
            "no site-specific official rules were found.")

# ---------------------------------------------------------------- site customs (not rules)
# These words are the `rules` of the mosque sites now (see `_RULES` above), so only Beket-Ata keeps an
# `etiquette` field: its site customs, from a media article, labelled as not official.
F("beket-ata", "etiquette",
  "weproject.media материалы бойынша (ресми ереже емес): бас киім бәріне керек — әйелдерге орамал, ерлерге кепка не капюшон; мешіт бөлмелерінен артымен шығу дәстүрі бар; мешітке түсетін жол тік, ыңғайлы аяқ киім киіңіз.",
  "По материалу weproject.media (не официальные правила): головной убор нужен всем — женщинам платок, мужчинам кепка или капюшон; из помещений мечети принято выходить спиной вперёд; спуск к мечети крутой, нужна удобная обувь.",
  "According to weproject.media (not official rules): everyone should cover their head — a headscarf for women, a cap or hood for men; by custom visitors leave the rooms of the mosque walking backwards; the descent to the mosque is steep, so wear comfortable shoes.",
  [("weproject-mosques", "Головной убор обязателен для всех: женщины надевают платок, а мужчины — кепку или капюшон."),
   ("weproject-mosques", "Выходить из помещений мечети принято спиной вперед"),
   ("weproject-mosques", "спуск к мечети крутой")],
  confidence="low", notes="Site customs come from a media article, not official rules; the general mosque rules are in `rules`.")

# ---------------------------------------------------------------- general records
F("kz-emergency-numbers", "contacts",
  "Қазақстандағы жедел нөмірлер: 112 — бірыңғай кезекші-диспетчерлік қызмет; 101 — өрт сөндіру қызметі; 102 — полиция; 103 — жедел жәрдем; 104 — газ қызметі. Маңғыстау облысының ТЖД дағдарыс жағдайларын басқару: +7 (7292) 701701.",
  "Экстренные номера в Казахстане: 112 — единая дежурно-диспетчерская служба; 101 — пожарная служба; 102 — полиция; 103 — скорая помощь; 104 — газовая служба. Управление в кризисных ситуациях ДЧС Мангистауской области: +7 (7292) 701701.",
  "Emergency numbers in Kazakhstan: 112 — single duty dispatch service; 101 — fire service; 102 — police; 103 — ambulance; 104 — gas service. Crisis management centre of the Mangystau Region Department of Emergency Situations: +7 (7292) 701701.",
  [("tourism-main", "102 Полиция 103 Скорая помощь 104 Газовая служба 101 Пожарная служба"),
   ("dchs", "112; +7 (7292) 701701; 31-90-99; 31-90-00")],
  confidence="high", as_of="2026-11-30")

F("mangystau-steppe-safety", "safety",
  "Дала сапарына жалпы кеңестер (нақты бір орын туралы емес). Маңғыстау ТЖД хабарлауынша (Lada.kz, 2026 ж. қараша), жаңбырлы күндері алыс сапарға шықпаған жөн: борпылдақ жолсыз жерде көлік батып қалуы мүмкін; шығар алдында көлікті, жанармай қорын және апаттық жинақты тексеріңіз; ауа райына байланысты тас жолда тоқтауға тура келсе, көліктен кетпей, көмек күтіңіз; төтенше жағдайда 112-ге қоңырау шалыңыз. Эколог Әділбек Қозыбақовтың кеңесі (Lada.kz, 11.04.2026): жарамды, жолсызға дайын көлік, домкрат, арқан, жанармай қоры, қосалқы дөңгелек, күрек пен тақтай; GPS-навигатор және мүмкін болса спутниктік телефон; бір адамға тәулігіне кемінде 5 л су; қабатты киім, бас киім, көзілдірік, күннен қорғайтын крем; жылан мен жәндіктерге қарсы шатырды жабық ұстап, аяқ киімді киер алдында тексеріңіз. ТЖМ (16.06.2025): аптапта далада ашық жерде от жақпаңыз, сөнбеген темекі тастамаңыз; өрт туралы 101 не 112-ге хабарлаңыз.",
  "Общие советы для поездки по степи (не про конкретное место). По сообщениям ДЧС Мангистауской области (Lada.kz, ноябрь 2026): в дожди лучше не ехать в дальние поездки — на размокшем бездорожье машина может застрять; перед выездом проверьте машину, запас топлива и аварийный набор; если из-за непогоды пришлось остановиться на трассе, не покидайте автомобиль и дождитесь помощи; в чрезвычайной ситуации звоните 112. Советы эколога Адильбека Козыбакова (Lada.kz, 11.04.2026): исправная машина, подготовленная к бездорожью, домкрат, трос, запас топлива, запасное колесо, лопаты и доски; GPS-навигатор и по возможности спутниковый телефон; не менее 5 л воды на человека в сутки; многослойная одежда, головной убор, очки и крем от солнца; держите палатку закрытой и проверяйте обувь из-за змей и насекомых. МЧС РК (16.06.2025): в жару не разводите костры на открытой местности и не бросайте непотушенные окурки; о пожаре сообщайте по 101 или 112.",
  "General advice for a trip in the steppe (not about a particular place). From the Mangystau Department of Emergency Situations (Lada.kz, November 2026): avoid long trips in rain, as a car can get stuck on soaked off-road ground; before leaving check the car, the fuel reserve and the emergency kit; if bad weather forces you to stop on a highway, stay with the car and wait for help; in an emergency call 112. Advice from ecologist Adilbek Kozybakov (Lada.kz, 11.04.2026): a sound vehicle prepared for off-road driving, a jack, tow rope, spare fuel, spare wheel, shovels and boards; a GPS navigator and if possible a satellite phone; at least 5 l of water per person per day; layered clothing, headwear, sunglasses and sunscreen; keep the tent closed and check your shoes because of snakes and insects. Ministry of Emergency Situations (16.06.2025): in hot weather do not light fires in the open or drop burning cigarette ends; report a fire to 101 or 112.",
  [("lada-dchs-rain", "из-за размокшего грунта автомобиль может застрять в грязи"),
   ("lada-dchs-storm", "проверить состояние зимних шин, запас топлива и наличие аварийного набора"),
   ("lada-dchs-storm", "спасатели рекомендуют не покидать автомобиль и дождаться помощи"),
   ("lada-steppe", "С собой необходимо иметь домкрат, трос, запас топлива и хотя бы одно запасное колесо."),
   ("lada-steppe", "на одного человека должно приходиться не менее 5 литров воды в сутки"),
   ("lada-steppe", "брать GPS-навигатор и, по возможности, спутниковый телефон"),
   ("lada-steppe", "палатку необходимо держать закрытой, а обувь - хранить внутри и проверять перед использованием"),
   ("mchs-summer", "не разжигать костры в лесах и на открытых территориях"),
   ("mchs-summer", "немедленно сообщать о возгораниях по телефону 101 или 112")],
  confidence="medium", as_of="2026-11-30",
  notes="The source's snake-bite and karakurt first-aid advice is deliberately not repeated: it is medical advice from a non-medical source.")
