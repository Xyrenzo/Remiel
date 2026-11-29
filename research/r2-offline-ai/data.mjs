// Synthetic PoC passages written for this sanity check (NOT verified facts for the KB).
export const passages = [
 {id:'bozzhyra#description', name:'Бозжыра', aliases:['Бозжира','Bozzhyra','Bozjyra'], text:'Урочище Бозжыра на плато Устюрт: белые меловые останцы и каньоны, один из главных природных символов Мангистау. Подъезд по грунтовой дороге, нужен внедорожник.'},
 {id:'bozzhyra#safety', name:'Бозжыра', aliases:['Бозжира','Bozzhyra','Bozjyra'], text:'Края обрывов осыпаются, не подъезжайте к кромке чинка. Мобильной связи нет. Не рекомендуется ехать одной машиной: сообщите маршрут и контрольное время возвращения.'},
 {id:'tuzbair#description', name:'Тузбаир', aliases:['Tuzbair','Тұзбайыр'], text:'Солончак (сор) Тузбаир у подножия меловых обрывов. После дождя поверхность сора становится вязкой и непроезжей, машины застревают.'},
 {id:'beket_ata#rules', name:'Бекет-Ата', aliases:['Beket-Ata','Бекет ата'], text:'Подземная мечеть Бекет-Ата — действующая святыня. Правила посещения: закрытая одежда, женщинам покрыть голову, внутри не шуметь, не курить и не распивать алкоголь, фотографировать только с разрешения.'},
 {id:'beket_ata#access', name:'Бекет-Ата', aliases:['Beket-Ata','Бекет ата'], text:'Мечеть находится в урочище Огланды. Дорога идёт от Жанаозена через Сенек, последний участок — грунтовка, к мечети спуск по лестнице.'},
 {id:'shakpak_ata#description', name:'Шакпак-Ата', aliases:['Shakpak-Ata'], text:'Подземная мечеть Шакпак-Ата высечена в скале на полуострове Тюб-Караган, памятник X–XIV веков.'},
 {id:'shopan_ata#hours', name:'Шопан-Ата', aliases:['Shopan-Ata'], text:'Паломнический комплекс Шопан-Ата открыт ежедневно с 8:00 до 20:00, есть дом паломника.'},
 {id:'fuel_shetpe#description', name:'АЗС Шетпе', aliases:['Shetpe'], text:'Автозаправочная станция в посёлке Шетпе: АИ-92, АИ-95, дизельное топливо. Работает круглосуточно.'},
 {id:'fuel_zhanaozen#description', name:'АЗС Жанаозен-1', aliases:['Zhanaozen'], text:'Заправка на въезде в Жанаозен: АИ-92, дизель, газ.'},
 {id:'hospital_zhanaozen#description', name:'Городская больница Жанаозена', aliases:['Zhanaozen'], text:'Многопрофильная больница, приёмный покой работает круглосуточно.'},
 {id:'dchs_shetpe#description', name:'Пост ДЧС Шетпе', aliases:['Shetpe'], text:'Пост службы спасения ДЧС в Шетпе. Единый номер экстренных служб 112.'},
 {id:'karagiye#description', name:'Впадина Карагие', aliases:['Karagiye','Қарақия'], text:'Бессточная впадина недалеко от Актау, дно на 132 м ниже уровня моря.'},
 {id:'sherkala#description', name:'Гора Шеркала', aliases:['Sherkala'], text:'Одиночная меловая гора-останец, издалека похожая на юрту.'},
 {id:'tamshaly#description', name:'Ущелье Тамшалы', aliases:['Tamshaly'], text:'Ущелье с небольшим озером, которое питают родники; в жару можно найти тень.'},
];
export const passageText = p => `${p.name} (${p.aliases.join(', ')}). ${p.text}`;

export const queries = [
 {lang:'ru', q:'какие правила посещения бекет аты', gold:'beket_ata#rules'},
 {lang:'ru', q:'где заправиться в шетпе', gold:'fuel_shetpe#description'},
 {lang:'ru', q:'можно ли проехать по тузбаиру после дождя', gold:'tuzbair#description'},
 {lang:'ru', q:'боджира опасно ехать одному?', gold:'bozzhyra#safety'},
 {lang:'ru', q:'больница в жанаозене ночью работает', gold:'hospital_zhanaozen#description'},
 {lang:'ru', q:'как доехать до бекет-ата', gold:'beket_ata#access'},
 {lang:'kk', q:'бекет атаға қай жолмен барамыз', gold:'beket_ata#access'},
 {lang:'kk', q:'бекет ата мешітінде өзімізді қалай ұстау керек', gold:'beket_ata#rules'},
 {lang:'kk', q:'бозжырада байланыс бар ма', gold:'bozzhyra#safety'},
 {lang:'kk', q:'шетпеде жанармай құятын жер бар ма', gold:'fuel_shetpe#description'},
 {lang:'kk', q:'жаңаөзенде аурухана түнде істей ме', gold:'hospital_zhanaozen#description'},
 {lang:'kk', q:'тұзбайырға жаңбырдан кейін баруға бола ма', gold:'tuzbair#description'},
 {lang:'kk', q:'bozjyrada baılanys bar ma', gold:'bozzhyra#safety'},
 {lang:'kk', q:'бекет атага кай жолмен барамыз', gold:'beket_ata#access'},
 {lang:'en', q:'is it safe to drive to bozjyra alone', gold:'bozzhyra#safety'},
 {lang:'en', q:'dress code for beket ata mosque', gold:'beket_ata#rules'},
 {lang:'en', q:'where can I get fuel near shetpe', gold:'fuel_shetpe#description'},
 {lang:'en', q:'is tuzbair salt flat passable after rain', gold:'tuzbair#description'},
 {lang:'en', q:'shopan ata opening hours', gold:'shopan_ata#hours'},
 {lang:'en', q:'where is the nearest hospital in zhanaozen', gold:'hospital_zhanaozen#description'},
];
// questions whose answer is NOT in the passages (abstention-threshold sanity check)
export const unanswerable = [
 {lang:'ru', q:'сколько стоит билет в бозжыру'},
 {lang:'kk', q:'шеркалада қонақ үй бар ма'},
 {lang:'en', q:'is there a cafe at karagiye'},
];
