import {snapshot} from "./snapshot.js";
import {wrun, wrunsOf} from "./word-runs.js";
import {safeDocument, applyRules, applyBlockRules, renderLibraryFields, resetLibraryFields, blankBlock, blockFingerprint, restoreBlock, compareBlock, exportBody, showTemplateOptions, stripReviewChrome} from "./review.js";

"use strict";
/* =====================================================================
   База операций – собрана по историям болезни.
   Поля модуля:
     label    – название в списке;  name – как пишется в документах
     code     – код номенклатуры;   group – раздел списка; order – порядок в протоколе
     big      – с ночёвкой;         dur  – ориентировочная длительность, мин
     zone     – eyes|face|nose|breast|body (режим и рекомендации)
     complaint, local, diag – жалобы, локальный статус, диагноз (МКБ в начале)
     protocol – описание операции ({pat} – пациентки/пациента, {IMPL} – эндопротезы, {HARVEST} – забор жира)
     tail     – локальный статус после операции (осмотры, выписка)
     abx      – антибиотик при выписке;  implant – эндопротезы;  dress – перевязка перед выпиской
     rec1     – препараты в 1-м экземпляре выписки;  beh2 / med2 – режим и препараты во 2-м экземпляре
   ===================================================================== */
const DEXAMETHASONE="Дексаметазон, таблетки 0,5 мг или раствор для инъекций 4 мг/мл. Применять 1 раз в день утром в дозе 8 мг: принять внутрь 16 таблеток по 0,5 мг или ввести внутримышечно 2 мл раствора. Использовать один из двух вариантов, согласованный с лечащим врачом.";
const HYPOTHIAZIDE="Гипотиазид, таблетки 100 мг. Принимать внутрь по 1 таблетке через день. Всего 3 приёма.";
const {operations, collections} = snapshot.library;
const OPS = Object.assign(Object.fromEntries(['forehead', 'frontal', 'temporal', 'smas', 'platysma', 'bullhorn', 'blef_up', 'zplasty', 'canthopexy', 'blef_low', 'blef_low_myo', 'blef_trans', 'pinch', 'lipofill_eye', 'rhino', 'rhino_rib', 'rhino_rev', 'aug', 'mastopexy', 'reduction', 'mastopexy_aug', 'reendo', 'lipofill_breast', 'lipo', 'cheek_lift', 'mentoplasty', 'threads', 'co2', 'mastopexy_cv', 'mastopexy_rib', 'mastopexy_circ', 'impl_removal', 'gynecomastia', 'abdomino', 'septo', 'otoplasty', 'labioplasty', 'endobrow', 'platysma_med', 'lipofill_face', 'brow_tp', 'vasotomy', 'hardware_rem', 'teeth', 'chin_impl_rem', 'sarpe', 'bsso', 'hernia', 'brachio', 'lipofill_glut', 'earlobe', 'scar', 'lipofill_labia'].map(key => [key, {}])), {
mentoplasty:{apply(o,v){o.protocol=o.protocol.replace("{MM}",v.mm);}},
co2:{apply(o,v){const Z={face:"лица",faceneck:"лица и шеи",periorb:"периорбитальной области",perioral:"периоральной области"}[v.zone];
      o.name="CO2-шлифовка "+Z;o.protocol=o.protocol.replace(/\{CO2Z\}/g,Z);o.diag="L57.4 Атрофия кожи "+Z;}},
impl_removal:{apply(o,v){
      o.protocol=o.protocol.replace("{ACC}",v.acc==="peri"?"разрезы кожи периареолярно":"разрезы кожи в области субмаммарной складки")
        .replace("{POCKET}",v.pocket==="retro"?"ретромаммарному":"ретропекторальному")
        .replace("{CAPS}",v.caps?"Выполнена капсулэктомия, имплантаты удалены вместе с капсулой.":"Капсула рассечена, имплантаты удалены.")
        .replace("{DRAIN}",v.drain?"Активные дренажи установлены в ложе через контрапертуры. ":"");
      if(v.caps)o.name="удаление эндопротезов молочных желез с капсулэктомией";
      o.name+=(v.pocket==="retro"?", расположенных ретромаммарно":", расположенных подмышечно");}},
abdomino:{apply(o,v){
      o.protocol=o.protocol.replace("{DIAST}",v.diast?"Отмечается расхождение прямых мышц живота. Пупок мобилизован. Пликация апоневроза прямых мышц отдельными швами с ушиванием пупочного кольца. ":"")
        .replace("{UMB}",v.umb?"Сформировано отверстие для пупка; пупок выведен и подшит послойно. ":"")
        .replace("{DRAIN}",v.drain?"Активные дренажи установлены подкожно через контрапертуры в лобковой области. ":"");
      if(v.diast){o.name="абдоминопластика, ушивание диастаза прямых мышц живота";o.diag+="; M62.0 Диастаз прямых мышц живота";}
      if(v.umb)o.name+=", пластика пупка";}},
sarpe:{apply(o,v){o.protocol=o.protocol.replace("{MM}",v.mm);}},
lipofill_glut:{apply(o,v){o.protocol=o.protocol.replace("{V}",v.v);}},
scar:{apply(o,v){const L=(v.loc||"").trim();
      ["name","complaint","local","diag","protocol"].forEach(f=>{o[f]=o[f].replace(/ ?\{LOC\}/g,L?" "+L:"");});}}
});
/* общий шаблон для объединённой липосакции; {Z} – зоны, {INF}/{ASP} – объёмы */
const LIPO = collections.LIPO;

/* ---------- зоны липосакции (раздел «Липосакция») ----------
   gen – как зона пишется в протоколе («в области …»); back – оперируется на животе;
   face – шейно-подбородочная зона; abd – передняя брюшная стенка */
const LIPO_ZONES = collections.LIPO_ZONES;
const LIPO_ZONE_BY_ID=Object.fromEntries(LIPO_ZONES.flatMap(g=>g[1]).map(z=>[z.id,z]));
/* ---------- параметры операций (галочки и списки в разделе «Операции») ----------
   opts – что показать в форме; apply(o, v) – как значения меняют текст модуля */
const must=(s,a,b)=>{return s.replace(a,b);};
Object.assign(OPS.blef_up,{
  opts:[{id:"pads",label:"Жировые пакеты",type:"select",def:"mc",choices:[["mc","медиальный и центральный"],["m","только медиальный"],["none","без удаления грыж"]]}],
  apply(o,v){
    const A="транссептальный доступ к жировым грыжам. Выделены раздельно медиальный, центральный пакеты – резецированы.";
    if(v.pads==="m")o.protocol=must(o.protocol,A,"транссептальный доступ к жировым грыжам. Выделен медиальный пакет – резецирован.");
    if(v.pads==="none"){o.protocol=must(o.protocol,"Выделена круговая мышца глаза, "+A,"Выделена круговая мышца глаза.");
      o.diag="Z41.1 Кожные избытки верхних век";o.local="при осмотре визуализируются избыточные мягкие ткани верхних век, избыточная кожная складка верхних век.";}
  }});
Object.assign(OPS.blef_trans,{
  opts:[{id:"pads",label:"Удалено грыж",type:"select",def:"3",choices:[["3","3 (медиальные, центральные, латеральные)"],["2","2 (медиальные и центральные)"]]}],
  apply(o,v){if(v.pads==="2")o.protocol=must(o.protocol,"удалены 3 грыжевых образования нижних век с обеих сторон – центральные, медиальные и латеральные жировые пакеты","удалены 2 грыжевых образования нижних век с обеих сторон – центральные и медиальные жировые пакеты");}});
Object.assign(OPS.platysma,{
  opts:[{id:"type",label:"Платизмопластика",type:"select",def:"lat",choices:[["lat","латеральная"],["latmed","латеральная и медиальная"]]}],
  apply(o,v){if(v.type==="latmed"){o.name="латеральная и медиальная платизмопластика";
    o.protocol="Через поперечный разрез в подподбородочной области выполнена медиальная платизмопластика: медиальные края платизмы мобилизованы и сшиты между собой. "+o.protocol;}}});
Object.assign(OPS.smas,{
  opts:[{id:"drain",label:"Активные дренажи",type:"check",def:true}],
  apply(o,v){if(!v.drain){o.protocol=must(o.protocol," Активные дренажи установлены подкожно.","");o.tail="компрессионная асептическая повязка сухая";}}});
/* горб и остеотомии: по умолчанию пьезо-нож (Piezotome CUBE), долото – по выбору */
const RH_CHISEL=" Долотом и рашпилем удален костный горб. Произведена двусторонняя медиальная и наружная боковая остеотомии.";
const RH_PIEZO=" При помощи ультразвукового пьезо-ножа удален костный горб, произведены двусторонние медиальная и наружная боковая остеотомии.";
const TOOL_OPT={id:"tool",label:"Инструмент",type:"select",def:"piezo",choices:[["piezo","пьезо-нож (Piezotome)"],["chisel","долото и рашпиль"]]};
Object.assign(OPS.rhino,{
  opts:[{id:"hump",label:"Удаление горба, остеотомии",type:"check",def:true},TOOL_OPT,
    {id:"fix",label:"В полости носа",type:"select",def:"tamp",choices:[["tamp","тампонада"],["splint","сплинты"]]}],
  apply(o,v){
    const piezo=v.tool!=="chisel";
    if(piezo)o.protocol=must(o.protocol,RH_CHISEL,RH_PIEZO);
    if(!v.hump){o.protocol=must(o.protocol,(piezo?RH_PIEZO:RH_CHISEL)+" Пирамида носа выровнена и сужена.","");}
    else if(piezo)o.piezo=true;
    if(v.fix==="splint")o.protocol=must(o.protocol,"фиксирующая повязка, тампонада носа.","в полость носа установлены сплинты, фиксирующая повязка.");}});
Object.assign(OPS.aug,{
  opts:[{id:"acc",label:"Доступ",type:"select",def:"peri",choices:[["peri","периареолярный"],["submam","субмаммарный"]]},
    {id:"plane",label:"Расположение имплантов",type:"select",def:"sub",choices:[["sub","подмышечно"],["retro","ретромаммарно (под железу)"]]},
    {id:"drain",label:"Активные дренажи",type:"check",def:true}],
  apply(o,v){
    if(v.acc==="submam"){o.name="маммопластика с эндопротезированием молочных желез субмаммарным доступом";
      o.protocol=must(o.protocol,"произведены разрезы кожи периареолярно, при помощи радиоволнового монополярного коагулятора иссечение тканей молочных желез до фасции большой грудной мышцы","произведены разрезы кожи в области субмаммарной складки длиной до 5 см, при помощи радиоволнового монополярного коагулятора рассечение тканей до фасции большой грудной мышцы");}
    if(v.plane==="retro")o.protocol=must(o.protocol,", далее выполнена диссекция большой грудной мышцы от грудной клетки и рассечение нижней порции волокон в месте медиального ее прикрепления, сформирован карман для имплантов.",", над фасцией большой грудной мышцы ретромаммарно сформирован карман для имплантов.");
    if(!v.drain)o.protocol=must(o.protocol," В сформированное ложе через контрапертуры из подмышечной области с обеих сторон установлены активные дренажи.","");
    if(!v.drain)o.tail="повязки сухие, компрессионное белье";}});
/* ---------- параметры новых и расширенных операций (по архивам хирургов) ---------- */
const plurTeeth=t=>/[,;]|\sи\s/.test(t)||(t.match(/\d\.\d/g)||[]).length>1;
Object.assign(OPS.teeth,{
  opts:[{id:"t",label:"Зуб(ы)",type:"text",def:"3.8",ph:"3.8 или 1.8, 2.8, 3.8, 4.8"}],
  apply(o,v){const t=(v.t||"").trim()||"____";
    if(plurTeeth(t)){o.name="удаление ретинированных зубов {T}";o.diag="K01.0 Ретинированные зубы {T}";
      o.protocol=o.protocol.replace("в проекции зуба {T} Sol.","в проекции зубов {T} Sol.").replace("Линейный разрез в проекции зуба {T}","Линейные разрезы в проекции зубов {T}").replace("удален зуб {T}","удалены зубы {T}");}
    ["name","diag","protocol"].forEach(f=>{o[f]=o[f].replace(/\{T\}/g,t);});}});
const LF_ZONES=[["nlf","носогубные складки","носогубных складок",true],["chin","подбородок","подбородка",true],["malar","скуловые области","скуловых областей"],
  ["tear","носослезные борозды","носослезных борозд"],["cheek","щеки (средняя треть)","щек"],["jaw","углы нижней челюсти","углов нижней челюсти"],["lips","губы","губ"],["temple","височные области","височных областей"]];
Object.assign(OPS.lipofill_face,{
  opts:LF_ZONES.map(([id,label,,def])=>({id,label,type:"check",def:!!def})).concat([{id:"v",label:"Объем в каждую область",type:"select",def:"3,0",choices:[["1,0","до 1,0 мл"],["2,0","до 2,0 мл"],["3,0","до 3,0 мл"],["5,0","до 5,0 мл"]]}]),
  apply(o,v){const zs=LF_ZONES.filter(z=>v[z[0]]).map(z=>z[2]);const Z=joinRu(zs.length?zs:["____"]);
    ["name","local","diag","protocol"].forEach(f=>{o[f]=o[f].replace(/\{Z\}/g,Z);});o.protocol=o.protocol.replace("{V}",v.v);}});
Object.assign(OPS.lipofill_eye,{
  label:"Липофилинг век (подглазничной области)",
  opts:[{id:"lids",label:"Зона",type:"select",def:"low",choices:[["low","нижние веки (подглазничная область)"],["up","верхние веки"],["both","верхние и нижние веки"]]}],
  apply(o,v){
    if(v.lids==="up"){o.name="липофилинг верхних век";o.complaint="эстетический дискомфорт от дефицита объема мягких тканей верхних век";
      o.local="дефицит объема мягких тканей верхних век.";o.diag="Z41.1 Дефицит объема мягких тканей верхних век";
      o.protocol=must(o.protocol,"в области нижних век в объеме до 1,5 мл","в области правого и левого верхних век в объеме до 2,0 мл");}
    if(v.lids==="both"){o.name="липофилинг верхних и нижних век";o.complaint="эстетический дискомфорт от дефицита объема мягких тканей верхних век и подглазничной области";
      o.local="дефицит объема мягких тканей верхних век и подглазничной области.";o.diag="Z41.1 Дефицит объема мягких тканей верхних и нижних век";
      o.protocol=must(o.protocol,"в области нижних век в объеме до 1,5 мл","в области верхних и нижних век в объеме до 1,5 мл");}}});
Object.assign(OPS.temporal,{
  opts:[{id:"endo",label:"Эндоскопически",type:"check",def:false}],
  apply(o,v){if(v.endo){o.name="эндоскопический височный лифтинг";
    o.protocol=must(o.protocol,"Тупым и острым способом отсепарованы мягкие ткани вдоль височной области до наружных углов бровей.","С использованием эндоскопического оборудования тупым и острым способом отсепарованы мягкие ткани вдоль височной области до наружных углов бровей.");}}});
OPS.smas.opts=[{id:"tech",label:"Техника",type:"select",def:"dis",choices:[["dis","отслойка SMAS"],["plic","пликация SMAS"]]}].concat(OPS.smas.opts);
OPS.smas.apply=(apply0=>function(o,v){apply0(o,v);
  if(v.tech==="plic"){o.name="пластика мягких тканей лица с пликацией SMAS";
    o.protocol=must(o.protocol,"Отслойка SMAS, подшивание к надкостнице височной области и предушной области.","Выполнена SMAS-пликация с использованием нитей Викрил 3/0.");}})(OPS.smas.apply);
OPS.rhino.opts=OPS.rhino.opts.concat([{id:"rev",label:"Повторная (корректирующая)",type:"check",def:false}]);
OPS.rhino.apply=(apply0=>function(o,v){apply0(o,v);
  if(v.rev){o.name="повторная риносептопластика";o.local="состояние после ранее перенесенной риносептопластики, "+o.local;
    o.diag=o.diag+"; Z54.0 Состояние после риносептопластики";}})(OPS.rhino.apply);
Object.assign(OPS.co2,{
  opts:[{id:"zone",label:"Зона шлифовки",type:"select",def:"face",choices:[["face","лицо"],["faceneck","лицо и шея"],["neckdec","шея и зона декольте"],["periorb","периорбитальная область"],["eyelids","веки"],
    ["perioral","периоральная область"],["chestabd","грудь и живот"],["vag","влагалище и промежность"]]}],
  apply(o,v){const Z={face:"лица",faceneck:"лица и шеи",neckdec:"шеи и зоны декольте",periorb:"периорбитальной области",eyelids:"век",perioral:"периоральной области",
      chestabd:"кожи груди и живота",vag:"влагалища и промежности"}[v.zone];
    o.name="CO2-шлифовка "+Z;o.protocol=o.protocol.replace(/\{CO2Z\}/g,Z).replace("Кожа в области кожи","Кожа в области");o.diag="L57.4 Атрофия кожи "+Z;
    if(v.zone==="chestabd"){o.zone="body";o.diag="L90.8 Снижение тургора кожи груди и живота";o.local="снижение тургора кожи груди и живота, атрофические изменения кожи.";}
    if(v.zone==="vag"){o.zone="intim";o.diag="N89.8 Снижение тургора тканей влагалища и промежности";o.local="снижение тургора тканей влагалища и промежности.";
      o.complaint="дискомфорт от снижения тургора тканей влагалища";o.protocol="Влагалище и промежность трёхкратно обработаны водным раствором хлоргексидина. Выполнена лазерная фракционная шлифовка влагалища и промежности на аппарате ДОТ 2 smart side. Обработка Бетадин.";
      o.rec1=[];o.beh2=["Половой покой. Воздерживаться от половых контактов в течение 2 недель."];o.med2=[];o.tail="без патологического отделяемого";}}});
Object.assign(OPS.gynecomastia,{
  opts:[{id:"nm",label:"Название",type:"select",def:"corr",choices:[["corr","коррекция гинекомастии"],["mast","двусторонняя подкожная мастэктомия"]]}],
  apply(o,v){if(v.nm==="mast"){o.name="двусторонняя подкожная мастэктомия";o.label="Подкожная мастэктомия";}}});
Object.assign(OPS.hardware_rem,{
  opts:[
    {id:"device",label:"Вид конструкции",type:"select",def:"",choices:[["","Укажите вид"],["splint","назубная шина"],["internal","пластины / винты"],["other","другая конструкция"]]},
    {id:"jaws",label:"Область удаления",type:"select",def:"",choices:[["","Укажите область"],["upper","верхняя челюсть"],["lower","нижняя челюсть"],["both","обе челюсти"]]}
  ],
  apply(o,v){
    const site={upper:"в области верхней челюсти",lower:"в области нижней челюсти",both:"в области обеих челюстей"}[v.jaws]||"в области "+ "________";
    const title={splint:"снятие назубной шины",internal:"удаление внутренней фиксации (пластин / винтов)",other:"удаление другой конструкции"}[v.device]||"снятие металлоконструкции";
    o.name=title+" "+site;
    o.local="Вид конструкции, положение и состояние тканей "+site+": ________.";
    o.protocol="Вмешательство "+site+": "+title+". Вид и количество удалённых элементов, состояние тканей и дополнительные действия: ________.";
  }
});
Object.assign(OPS.otoplasty,{
  opts:[{id:"side",label:"Сторона",type:"select",def:"both",choices:[["both","обе ушные раковины"],["r","правая"],["l","левая"]]}],
  apply(o,v){if(v.side==="both")return;
    const S=v.side==="r"?"правой":"левой", Sn=v.side==="r"?"правая":"левая";
    o.name="отопластика "+(v.side==="r"?"справа":"слева");
    o.protocol=o.protocol.replace(/ушных раковин/g,S+" ушной раковины");
    o.local=Sn+" ушная раковина оттопырена, противозавиток сглажен, угол между ушной раковиной и височной областью увеличен.";
    o.diag="Q17.5 Оттопыренная "+Sn+" ушная раковина";}});
Object.assign(OPS.earlobe,{
  opts:[{id:"side",label:"Сторона",type:"select",def:"both",choices:[["both","обе мочки"],["r","правая"],["l","левая"]]}],
  apply(o,v){if(v.side==="both")return;
    const S=v.side==="r"?"правой":"левой";
    ["name","local","diag","protocol","tail"].forEach(f=>{o[f]=o[f].replace(/мочек ушных раковин/g,"мочки "+S+" ушной раковины");});
    o.local=o.local.replace("деформированные отверстия","деформированное отверстие");}});
Object.assign(OPS.mentoplasty,{
  group:"Челюстно-лицевая",label:"Ментопластика / гениопластика (остеотомия подбородка)",
  opts:[{id:"dir",label:"Вмешательство",type:"select",def:"adv",choices:[["adv","выдвижение вперед"],["red","уменьшение высоты"],["smooth","сглаживание выступа"]]},
    {id:"mm",label:"На сколько",type:"select",def:"6",choices:[["2","2 мм"],["3","3 мм"],["4","4 мм"],["5","5 мм"],["6","6 мм"],["7","7 мм"],["8","8 мм"],["10","10 мм"]]},
    {id:"nm",label:"Название",type:"select",def:"mento",choices:[["mento","ментопластика"],["genio","гениопластика"]]}],
  apply(o,v){
    o.piezo=true;
    if(v.nm==="genio")o.name="гениопластика";
    if(v.dir==="red"){o.protocol=must(o.protocol,"с выдвижением костного отдела вперед на {MM} мм","с уменьшением высоты костного фрагмента на {MM} мм со стачиванием костных краев подбородочного сегмента");
      o.local="избыточная высота подбородочного отдела нижней челюсти.";o.diag="K07.1 Аномалия развития челюстей. Избыточная высота подбородочного отдела";
      o.complaint="эстетический дискомфорт от внешнего вида подбородка";}
    if(v.dir==="smooth"){o.protocol=must(o.protocol,"проведена остеотомия подбородочного сегмента ультразвуковым пьезо-ножом с выдвижением костного отдела вперед на {MM} мм. Костный фрагмент фиксирован двумя пластинами Конмед, 8 винтов d = 2,0.","выполнено сглаживание подбородочного выступа ультразвуковым пьезо-ножом.");
      o.local="избыточная проекция подбородочного выступа нижней челюсти.";o.diag="K07.1 Аномалия развития челюстей. Деформация подбородочного отдела";
      o.complaint="эстетический дискомфорт от внешнего вида подбородка";}
    o.protocol=o.protocol.replace("{MM}",v.mm);}});
Object.assign(OPS.rhino_rib,{
  opts:[TOOL_OPT],
  apply(o,v){if(v.tool==="chisel")return;
    o.piezo=true;
    o.protocol=must(o.protocol,"Выполнены двусторонние латеральные и медиальные остеотомии.","При помощи ультразвукового пьезо-ножа выполнены двусторонние латеральные и медиальные остеотомии.");
    o.protocol=must(o.protocol,"Рашпилем сглажены переходы костной пирамиды.","Пьезо-ножом сглажены переходы костной пирамиды.");}});
const OP_GROUPS = collections.OP_GROUPS;
/* ---------- должности в подписи ---------- */
const POS_PLAST="Врач - пластический хирург";
const POSITIONS = collections.POSITIONS;
const EXT_TEMPLATES = collections.EXT_TEMPLATES;
/* ---------- назначения: быстрый выбор антибиотиков (по частоте в архиве) ---------- */
const ABX_IN = collections.ABX_IN;
const ABX_OUT = collections.ABX_OUT;
/* ---------- библиотека назначений для подсказок (самые частые строки рекомендаций в архиве) ----------
   z – зоны операций, для которых предлагать ("all" – всегда); kind: beh – режим, med – препарат */
const REC_LIB = collections.REC_LIB;
/* ---------------- общие тексты ---------------- */
const T = collections.T;
/* виды анестезии */
const ANEST = collections.ANEST;
/* =====================================================================
   ОСМОТРЫ (режим «Осмотр»): облачка для граф осмотра.
   f – графа: compl жалобы, morbi анамнез заболевания, local локальный статус, dx осложнение,
              done выполнено, rec рекомендовано, concl заключение при неявке;
   z – зоны операций ("all" – всем); ops – операции, для которых облачко показывать первым;
   a – пишется с областью («отек правого верхнего века», «отек в области …»);
   x – взаимоисключающая группа; p – фраза о телефонном контакте; link – что отметить вместе;
   {ж|м} – по полу пациента.
   ===================================================================== */
const EX_TYPES = collections.EX_TYPES;
const EX_VISIT_NAMES=Object.fromEntries(EX_TYPES);
const administrativeVisit=ex=>ex.type==="noshow"||ex.type==="reschedule";
/* области по зонам: both – обе стороны / без стороны, r / l – справа / слева (родительный падеж) */
const EX_AREAS = collections.EX_AREAS;
const EX_ZONE_LABEL = collections.EX_ZONE_LABEL;
const LOW_LIDS=["blef_low","blef_low_myo","blef_trans","pinch","canthopexy"], IMPL=["aug","mastopexy_aug","reendo","impl_removal"],
  BROWS=["forehead","endobrow","frontal","temporal"];
const EX_CHIPS = collections.EX_CHIPS;
const EX_CHIP=Object.fromEntries(EX_CHIPS.map(c=>[c.id,c]));
/* шаблоны по типу осмотра: что отмечено сразу; next – явка через N дней (0 – без явки) */
const EX_PRESET = collections.EX_PRESET;

const legacyHandlers = Object.fromEntries(Object.entries(OPS).map(([key, operation]) => [key, operation.apply]));
Object.keys(OPS).forEach(key => delete OPS[key]);
for (const {id, base, ...operation} of operations) {
  OPS[id] = {...operation, base, apply: legacyHandlers[base]};
}

"use strict";
const MONTHS=["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const escAttr=s=>esc(s).replace(/"/g,"&quot;");
const pad=n=>String(n).padStart(2,"0");
const lcFirst=s=>s?s.charAt(0).toLowerCase()+s.slice(1):s;
const ucFirst=s=>s?s.charAt(0).toUpperCase()+s.slice(1):s;
const normKey=x=>String(x).replace(/<[^>]+>/g,"").trim().toLowerCase();
/* уникальные строки (без тегов и регистра) */
const uniq=arr=>{const seen=new Set();return arr.filter(x=>{const k=normKey(x);if(!k||seen.has(k))return false;seen.add(k);return true;});};
const FIO_BLANK="_______________________";
const BLANK="________";
const PAGE_BREAK="page-break-before:always;mso-page-break-before:always;";

/* ===== Word-safe разметка: только <b>, <u>, <p style=...> ===== */
/* абзацы сдвинуты влево на 1,5 см (как в историях: поле 2,5 см, отступ −1,5 см) */
const PM='margin:0 0 0 -1.5cm;padding:0;font-family:\'Times New Roman\',Times,serif;font-size:11pt;line-height:1.15;color:#000;';
const P  =html=>'<p style="'+PM+'">'+html+'</p>';
const PC =html=>'<p style="'+PM+'text-align:center">'+html+'</p>';
const PB =()=>'<p style="'+PM+'">&nbsp;</p>';
const PR =html=>'<p style="'+PM+'text-align:right">'+html+'</p>';
const BL =(label,text)=>P('<b data-label>'+label+'</b> '+(text||''));
function BLmulti(label,text){
  const lines=String(text).split("\n").map(s=>s.trim()).filter(Boolean);
  if(!lines.length)return BL(label,"");
  return BL(label,esc(lines[0]))+lines.slice(1).map(l=>P(esc(l))).join("");
}
const linesP=text=>String(text).split("\n").map(s=>s.trim()).filter(Boolean).map(l=>P(esc(l))).join("");
const oneLine=text=>String(text).split("\n").map(s=>s.trim()).filter(Boolean).join(" ");

function fmtDate(d){return pad(d.getDate())+" "+MONTHS[d.getMonth()]+" "+d.getFullYear()+" г.";}
function fmtShort(d){return pad(d.getDate())+"."+pad(d.getMonth()+1)+"."+String(d.getFullYear()).slice(2);}
function fmtDMY(d){return pad(d.getDate())+"."+pad(d.getMonth()+1)+"."+d.getFullYear();}
function fmtTime(h,m){return pad(h)+" час. "+pad(m)+" мин.";}
function localISO(d){return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());}
function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x;}
function ageAt(dob,on){
  let a=on.getFullYear()-dob.getFullYear();
  if(on.getMonth()<dob.getMonth()||(on.getMonth()===dob.getMonth()&&on.getDate()<dob.getDate()))a--;
  return a;
}
function yearsWord(n){const a=n%10,b=n%100;if(a===1&&b!==11)return"год";if(a>=2&&a<=4&&(b<12||b>14))return"года";return"лет";}
function detectSex(fio,mode){
  if(mode==="f")return"f"; if(mode==="m")return"m";
  const parts=fio.trim().toLowerCase().split(/\s+/); if(!parts[0])return"f";
  if(parts[2]){
    if(/(вна|чна|кызы)$/.test(parts[2]))return"f";
    if(/(вич|ич|оглы)$/.test(parts[2]))return"m";
  }
  const sur=parts[0];
  if(/(ова|ева|ёва|ина|ына|ая)$/.test(sur))return"f";
  if(/(ов|ев|ёв|ин|ын|ий|ой|ых|их)$/.test(sur))return"m";
  if(parts[1]&&/[аяь]$/.test(parts[1]))return"f";
  return"f";
}
const BLOOD_TXT={
 "0(I)+":{group:"0 (I) первая",rh:"(+) положительный"},
 "0(I)-":{group:"0 (I) первая",rh:"(−) отрицательный"},
 "A(II)+":{group:"А (II) вторая",rh:"(+) положительный"},
 "A(II)-":{group:"А (II) вторая",rh:"(−) отрицательный"},
 "B(III)+":{group:"В (III) третья",rh:"(+) положительный"},
 "B(III)-":{group:"В (III) третья",rh:"(−) отрицательный"},
 "AB(IV)+":{group:"АВ (IV) четвертая",rh:"(+) положительный"},
 "AB(IV)-":{group:"АВ (IV) четвертая",rh:"(−) отрицательный"}};

/* ---------- карточки операций: группы сворачиваются, параметры – прямо под отмеченной карточкой ---------- */
const opsBox=$("ops");
const byOrder=(a,b)=>OPS[a].order-OPS[b].order;
const ZONE_LABELS=LIPO_ZONES.flatMap(g=>g[1]).map(z=>z.label).join(" ");
(()=>{
  OP_GROUPS.forEach(title=>{
    const keys=Object.keys(OPS).filter(k=>OPS[k].group===title&&!OPS[k].hidden).sort((a,b)=>(OPS[a].nord??OPS[a].order)-(OPS[b].nord??OPS[b].order));
    if(!keys.length)return;
    const g=document.createElement("div");g.className="opgroup collapsed";
    g.innerHTML='<button type="button" class="opgroup-title"><svg class="i gchev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>'
      +'<span>'+esc(title)+'</span><span class="gcount"></span></button><div class="opgroup-body"></div>';
    const body=g.querySelector(".opgroup-body");
    keys.forEach(k=>{
      const o=OPS[k], lipo=k==="lipo";
      const w=document.createElement("div");w.className="op-wrap";w.dataset.k=k;
      w.dataset.search=(o.label+" "+(o.name||"")+" "+(o.code||"")+" "+title+(lipo?" "+ZONE_LABELS:"")).toLowerCase();
      const meta=lipo?'зоны отмечаются после выбора · ~30 мин на зону':'~'+(o.dur||40)+' мин';
      w.innerHTML='<label class="op"><input type="checkbox" value="'+k+'"><span class="op-check"><svg viewBox="0 0 24 24"><path d="M5 12.5 10 17 19 7"/></svg></span>'
        +'<span class="op-text"><span class="op-name">'+esc(o.label)+'</span>'
        +'<span class="op-meta">'+meta+(o.big?' · <em>с ночёвкой</em>':'')+'</span></span></label>'
        +'<div class="op-extra" hidden><div class="op-opts"></div></div>';
      body.appendChild(w);
    });
    g.querySelector(".opgroup-title").addEventListener("click",()=>{g.classList.toggle("collapsed");g.dataset.user="1";});
    opsBox.appendChild(g);
  });
})();
const cardInputs=()=>[...opsBox.querySelectorAll("label.op > input")];
/* группы: открыты те, где есть отмеченные (если врач сам не свернул/развернул) */
function syncGroups(){
  const q=$("opFilter").value.trim();
  opsBox.querySelectorAll(".opgroup").forEach(g=>{
    const n=g.querySelectorAll("label.op > input:checked").length, total=g.querySelectorAll(".op-wrap").length;
    g.querySelector(".gcount").textContent=n?n+" из "+total:String(total);
    g.classList.toggle("has-sel",n>0);
    if(!q&&!g.dataset.user)g.classList.toggle("collapsed",n===0);
  });
}
$("opFilter").addEventListener("input",()=>{
  const q=$("opFilter").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  opsBox.querySelectorAll(".opgroup").forEach(g=>{
    let any=false;
    g.querySelectorAll(".op-wrap").forEach(w=>{
      const show=!q.length||q.every(x=>w.dataset.search.includes(x))||w.querySelector("label.op > input").checked;
      w.hidden=!show; if(show)any=true;
    });
    g.hidden=!any;
    if(q.length)g.classList.toggle("collapsed",!any); else {delete g.dataset.user;}
  });
  if(!q.length)syncGroups();
});
/* ---------- зоны липосакции (показываются под карточкой «Липосакция») ---------- */
$("lipoZones").innerHTML=LIPO_ZONES.map(([g,zs])=>'<div class="lipo-g"><div class="lipo-g-t">'+esc(g)+'</div><div class="lipo-grid">'
  +zs.map(z=>'<label class="optchk"><input type="checkbox" value="'+z.id+'"> '+esc(z.label)+'</label>').join("")+'</div></div>').join("");
const lipoZoneIds=()=>[...document.querySelectorAll("#lipoZones input:checked")].map(i=>i.value);
const lipoCard=()=>opsBox.querySelector('label.op > input[value="lipo"]');
const selKeys=()=>cardInputs().filter(i=>i.checked&&(i.value!=="lipo"||lipoZoneIds().length)).map(i=>i.value);
const isBigKey=k=>OPS[k].big;
function updateDischDefault(){
  if(!$("tDisch").dataset.dirty)$("tDisch").value=$("overnight").checked?"12:00":"14:00";
}
function updatePanels(){
  $("nightsRow").hidden=!$("overnight").checked;
  $("consultRow").hidden=!$("consult").checked;
}
/* ---------- параметры операций (галочки / списки) ---------- */
const optVals={};   /* key -> {id: value}; сохраняются при снятии/повторном выборе операции */
const optDefaults=k=>Object.fromEntries((OPS[k]?.opts||[]).map(x=>[x.id,x.def]));
const optOf=k=>Object.assign(optDefaults(k),optVals[k]||{});
function optsHtml(k){
  const v=optVals[k]||{};
  return (OPS[k]?.opts||[]).map(x=>{
    const id='opt_'+k+'_'+x.id;
    if(x.type==="check")return '<label class="optchk" for="'+id+'"><input type="checkbox" id="'+id+'" data-k="'+k+'" data-o="'+x.id+'"'+(v[x.id]===true?' checked':'')+'> '+esc(x.label)+(v[x.id]===undefined&&x.def?' <small>· в шаблоне включено</small>':'')+'</label>';
    if(x.type==="text")return '<div class="optsel"><label for="'+id+'">'+esc(x.label)+'</label><input type="text" id="'+id+'" data-k="'+k+'" data-o="'+x.id+'" value="'+esc(v[x.id]||"")+'" placeholder="'+esc(x.ph||x.def||"")+'" autocomplete="off"></div>';
    return '<div class="optsel"><label for="'+id+'">'+esc(x.label)+'</label><select id="'+id+'" data-k="'+k+'" data-o="'+x.id+'">'
      +'<option value="__template">По шаблону</option>'+x.choices.map(([cv,ct])=>'<option value="'+escAttr(cv)+'"'+(v[x.id]===cv?' selected':'')+'>'+esc(ct)+(cv===x.def?' (вариант шаблона)':'')+'</option>').join("")+'</select></div>';
  }).join("");
}
/* показать под отмеченными карточками их параметры; эндопротезы – под первой операцией с имплантами, зоны – под липосакцией */
function renderOpts(){
  const park=$("parking"); let implHost=null;
  opsBox.querySelectorAll(".op-wrap").forEach(w=>{
    const k=w.dataset.k, on=w.querySelector("label.op > input").checked, ex=w.querySelector(".op-extra");
    const opts=on?optsHtml(k):"";
    w.querySelector(".op-opts").innerHTML=opts;
    for(const field of w.querySelectorAll(".op-opts input[type=checkbox]")){
      const option=OPS[k].opts.find(x=>x.id===field.dataset.o);
      if(option.def&&optVals[k]?.[option.id]===undefined){
        field.indeterminate=true;
        field.checked=true;
      }
    }
    showTemplateOptions(w.querySelector(".op-opts"),OPS[k]?.opts||[],optOf(k));
    if(on&&OPS[k].implant&&!implHost)implHost=ex;
    if(k==="lipo")(on?ex:park).appendChild($("lipoBox"));
    ex.hidden=!(on&&(opts||k==="lipo"||(OPS[k].implant&&implHost===ex)));
  });
  (implHost||park).appendChild($("implBox"));
  syncGroups();
}

/* ---------- второй врач: какие операции его ---------- */
const ops2Sel=new Set();
let customOn=false;
const customName=()=>customOn?oneLine(val("customName")):"";
function renderOps2(){
  const on=$("doc2On").checked;
  $("doc2Box").hidden=!on; $("consult2Fld").hidden=!on;
  document.querySelectorAll("#ops2List input").forEach(i=>i.checked?ops2Sel.add(i.value):ops2Sel.delete(i.value));
  const entries=selKeys().sort(byOrder).map(k=>[k,OPS[k].label]);
  if(customName())entries.push(["custom",customName()]);
  $("ops2List").innerHTML=entries.length?entries.map(([k,label])=>'<label class="optchk"><input type="checkbox" value="'+k+'"'+(ops2Sel.has(k)?' checked':'')+'> '+esc(label)+'</label>').join("")
    :'Сначала выберите операции в разделе 2.';
}
$("ops2List").addEventListener("change",()=>{renderOps2();schedule();});
$("doc2On").addEventListener("change",()=>{renderOps2();schedule();});

/* «На ночь» включается автоматически в момент добавления первой крупной операции */
let prevAnyBig=false;
opsBox.addEventListener("input",e=>{
  const el=e.target;
  if(el.dataset.o&&el.type==="text"){const k=el.dataset.k;optVals[k]=optVals[k]||{};optVals[k][el.dataset.o]=el.value; showTemplateOptions(el.closest(".op-opts"),OPS[k].opts,optOf(k));schedule();}
});
opsBox.addEventListener("change",e=>{
  const el=e.target;
  if(el.dataset.o){   /* параметр операции */
    const k=el.dataset.k; optVals[k]=optVals[k]||{};
    if(el.tagName==="SELECT"&&el.value==="__template")delete optVals[k][el.dataset.o];
    else optVals[k][el.dataset.o]=el.type==="checkbox"?el.checked:el.value;
    showTemplateOptions(el.closest(".op-opts"),OPS[k].opts,optOf(k));
    schedule(); return;
  }
  if(el.closest("#lipoZones")){if(lipoZoneIds().length&&!lipoCard().checked)lipoCard().checked=true;onOpsChange();return;}
  if(el.matches("label.op > input"))onOpsChange();
});
function onOpsChange(){
  const anyBig=selKeys().some(isBigKey);
  if(anyBig&&!prevAnyBig)$("overnight").checked=true;
  prevAnyBig=anyBig;
  updateDischDefault();updatePanels();renderOpts();renderOps2();
  schedule();
}
$("overnight").addEventListener("change",()=>{delete $("tDisch").dataset.dirty;updateDischDefault();updatePanels();});
$("consult").addEventListener("change",updatePanels);
$("tDisch").addEventListener("input",()=>{$("tDisch").dataset.dirty="1";});

/* ---------- сбор входных данных ---------- */
const val=id=>$(id).value.trim();

const CLINIC_HEADER={enabled:false,org:"",legalName:"",address:"",contacts:"",ogrn:""};
const HEADER_FIELDS={org:"headerOrg",legalName:"headerLegalName",address:"headerAddress",contacts:"headerContacts",ogrn:"headerOgrn"};
let headerSettings={...CLINIC_HEADER};
function applyHeaderSettings(){
  $("hdrBtn").setAttribute("aria-pressed",String(headerSettings.enabled));
  const label=headerSettings.enabled?"Убрать шапку":"Шапка";
  $("hdrBtn").querySelector(".lbl-t").textContent=label;
  $("hdrBtn").title=headerSettings.enabled?"Убрать шапку организации":"Добавить шапку организации";
}
$("hdrBtn").addEventListener("click",()=>{
  headerSettings.enabled=!headerSettings.enabled;
  applyHeaderSettings();
  generate();
});
function fillHeaderForm(header){
  Object.entries(HEADER_FIELDS).forEach(([key,id])=>$(id).value=header[key]);
}
$("headerSettings").addEventListener("click",()=>{
  fillHeaderForm(headerSettings);
  $("settingsPop").hidden=true;
  $("headerDialog").showModal();
});
$("headerRestore").addEventListener("click",()=>fillHeaderForm(CLINIC_HEADER));
$("headerForm").addEventListener("submit",e=>{
  e.preventDefault();
  headerSettings={enabled:true,...Object.fromEntries(Object.entries(HEADER_FIELDS).map(([key,id])=>[key,val(id)]))};
  applyHeaderSettings();
  $("headerDialog").close();
  generate();
});
applyHeaderSettings();
function isTemplateFinding(id){
  const field=$(id);
  return !!field.defaultValue&&!field.dataset.recorded&&val(id)===field.defaultValue;
}
const VITAL_FIELDS={
  adm:{HR:"hrAdm",BP:"bpAdm",T:"tAdm"},
  post:{HR:"hrPost",BP:"bpPost",T:"tPost"},
  disch:{HR:"hrDis",BP:"bpDis",T:"tDis"}
};
const VITAL_IDS=Object.values(VITAL_FIELDS).flatMap(Object.values);
function readVitals(fields){
  return Object.fromEntries(Object.entries(fields).map(([key,id])=>[key,val(id)]));
}
function historyFieldText(id){
  const text=val(id);
  return text?text+(isTemplateFinding(id)?" (по шаблону)":""):BLANK;
}
function collect(){
  const sel=selKeys().sort(byOrder);
  const name=customName(), manualOnly=!!name&&!sel.length&&!extOn;
  const dxCode=regionCode(val("customDxCode")), serviceCode=regionCode(val("customService"));
  const custom=name?{name,dx:oneLine(val("customDx")),dxCode:codeFormat.test(dxCode)?dxCode:"",
    service:serviceFormat.test(serviceCode)?serviceCode:"",protocol:val("customProtocol"),
    dept:val("customDept"),urgency:val("customUrgency"),anest:val("customAnest"),
    complaint:oneLine(val("customComplaint")),morbi:oneLine(val("customMorbi")),local:oneLine(val("customLocal")),
    post:val("customPost"),rec:val("customRec")}:null;
  const fio=val("fio");
  const dop=$("dop").value?new Date($("dop").value+"T00:00:00"):new Date(new Date().setHours(0,0,0,0));
  const overnight=$("overnight").checked;
  let anest=$("anest").value;
  if(anest==="auto")anest=manualOnly?"":sel.some(isBigKey)?"eth":"lma";
  const A=manualOnly?{
    type:custom.anest||ANEST[anest]?.type||BLANK,short:custom.anest||ANEST[anest]?.short||"",
    plan:custom.anest||ANEST[anest]?.plan||"",preop:custom.anest||ANEST[anest]?.preop||"",premed:BLANK,meds:""
  }:ANEST[anest];
  const position=val("position");
  const c={
    sel, custom, manualOnly, fio, fioText:fio||FIO_BLANK, card:val("card"),
    dob:$("dob").value?new Date($("dob").value+"T00:00:00"):null, dop,
    sex:detectSex(fio,$("sex").value),
    blood:$("blood").value, height:val("height"), weight:val("weight"),
    allergy:historyFieldText("allergy"), habits:val("habits")||BLANK, past:val("past")||BLANK,
    therapy:historyFieldText("therapy"), heredity:val("heredity")||BLANK, implHist:val("implHist")||"–",
    concom:oneLine($("concom").value)||BLANK, compl:val("compl")||BLANK,
    anamnesis:val("anamnesis"), labs:val("labs"),
    anest, A,
    overnight, nights:overnight?Math.min(7,Math.max(1,parseInt($("nights").value,10)||1)):0,
    opStart:$("tOpStart").value||"10:00", opEnd:$("tOpEnd").value||"",
    tPrimary:$("tPrimary").value||"09:00", tPreop:$("tPreop").value||"09:30",
    tEve:$("tEve").value||"20:00", tMor:$("tMor").value||"10:00", tDay:$("tDay").value||"12:00",
    tDisch:$("tDisch").value||(overnight?"12:00":"14:00"),
    consult:$("consult").checked, dConsult:$("dConsult").value?new Date($("dConsult").value+"T00:00:00"):null,
    bloodLoss:val("bloodLoss")||BLANK, phone:val("phone"),
    abxOp:val("abxOp"), abx:val("abx"), abxOut:val("abxOut"),
    opComplications:val("opComplications"),
    templateFindings:{complications:isTemplateFinding("opComplications"),loss:isTemplateFinding("bloodLoss")},
    rehab:$("rehab").checked, header:{...headerSettings},
    doctor:val("doctor")||BLANK, position:manualOnly&&position==="Врач - пластический хирург"?"Врач":position||(manualOnly?"Врач":"Врач - пластический хирург"),
    doc2:$("doc2On").checked?{name:val("doctor2")||BLANK,position:val("position2")||"Врач - пластический хирург",phone:val("phone2"),assistant:val("assistant2")}:null,
    ops2:new Set([...document.querySelectorAll("#ops2List input:checked")].map(i=>i.value)),
    dConsult2:$("dConsult2").value?new Date($("dConsult2").value+"T00:00:00"):null,
    assistant:val("assistant")||"------", nurse:val("nurse")||BLANK, anesth:val("anesth")||BLANK, anesNurse:val("anesNurse")||BLANK,
    impl:{brand:val("implBrand"),vol:val("implVol"),ref:val("implRef"),snR:val("implSnR"),snL:val("implSnL")},
    chronic:val("chronic")||BLANK,
    vit:Object.fromEntries(Object.entries(VITAL_FIELDS).map(([phase,fields])=>[phase,readVitals(fields)])),
    lipoInf:val("lipoInf"), lipoAsp:val("lipoAsp"), lipoZones:lipoCard().checked?lipoZoneIds().map(id=>LIPO_ZONE_BY_ID[id]):[]
  };
  c.ext=extOn?{name:val("extName")||BLANK,position:val("extPos")||"Врач",op:val("extOp"),code:val("extCode"),
    dur:Math.max(0,parseInt($("extDur").value,10)||60),asst:val("extAsst"),diag:oneLine($("extDiag").value),
    complaint:val("extComplaint"),local:oneLine($("extLocal").value),proto:$("extProto").value,rec:$("extRec").value.trim()}:null;
  c.doctors=[{name:c.doctor,position:c.position,phone:c.phone}].concat(c.doc2?[c.doc2]:[]);
  if(c.ext){c.extDoc={name:c.ext.name,position:c.ext.position,phone:""};c.doctors.push(c.extDoc);}
  return c;
}

/* ---------- состав вмешательства: зоны липосакции сливаются, жир для липофилинга забирается один раз ---------- */
function joinRu(arr){return arr.length<2?arr.join(""):arr.slice(0,-1).join(", ")+" и "+arr[arr.length-1];}
function implText(c){
  const i=c.impl;
  return (i.brand||"–")+" "+(i.vol?i.vol+" cc":"–")+(i.ref?" REF "+i.ref:"")+" SN "+(i.snR||"–")+" (правый), SN "+(i.snL||"–")+" (левый)";
}
const FAT_PREP="Забранная при липосакции жировая ткань очищена, обработана, отделена от элементов крови и продуктов кровяного происхождения и подготовлена к трансплантации.";
/* одна липосакция из всех отмеченных зон: перечисление зон, положение на столе, коды, режим */
function lipoOp(c,zones){
  /* «в области живота, боков и подподбородочной области»: зоны со словом «область» – в конце; если все такие – без лишнего «области» */
  const hasObl=z=>/област/.test(z.gen.replace(/\(.*?\)/g,""));
  const sorted=zones.filter(z=>!hasObl(z)).concat(zones.filter(hasObl));
  const Z=joinRu(sorted.map(z=>z.gen)), allObl=hasObl(sorted[0]);
  const IN_Z=(allObl?"в ":"в области ")+Z, OF_Z=(allObl?"":"области ")+Z;
  const sub=s=>s.replace(/\{IN_Z\}/g,IN_Z).replace(/\{OF_Z\}/g,OF_Z);
  const back=zones.some(z=>z.back), front=zones.some(z=>!z.back), face=zones.some(z=>z.face), body=zones.some(z=>!z.face);
  const pos=back&&front?"на животе, затем на спине":(back?"на животе":"на спине");
  const o=Object.assign({},LIPO,{key:"lipo",dur:zones.reduce((m,z)=>m+(z.dur||30),0),
    diagnosis:OPS.lipo.diagnosis,
    name:sub(LIPO.name),complaint:sub(LIPO.complaint),local:sub(LIPO.local),diag:sub(LIPO.diag),
    protocol:sub(LIPO.protocol).replace("{POS}",pos).replace("{INF}",c.lipoInf||"____").replace("{ASP}",c.lipoAsp||"____"),
    abdomen:zones.some(z=>z.abd),beh2:[...LIPO.beh2]});
  o.code=(body?["A16.01.034.001"]:[]).concat(face?["A16.30.058.008"]:[]).join(", ");
  o.short="липосакция "+Z;
  if(face)o.protocol=o.protocol.replace("Компрессионное белье.",body?"Компрессионное белье, круговая компрессионная повязка на шейно-подбородочную область.":"Круговая компрессионная повязка.");
  if(face){
    o.beh2.unshift("Компрессионную повязку на шейно-подбородочную область самостоятельно не снимать, не мочить;");
    o.tail=body?"повязки сухие, компрессионное белье, компрессионная повязка на шейно-подбородочной области":"компрессионная повязка на шейно-подбородочной области сухая";
  }
  if(!body){o.zone="face";o.order=16;o.nord=3;o.beh2=o.beh2.filter(s=>!/белья/.test(s));
    o.complaint="эстетический дискомфорт от избытков подкожно-жировой клетчатки "+IN_Z;}
  return o;
}
function opList(c){
  const out=[], zones=c.lipoZones;
  c.sel.forEach(k=>{const o=OPS[k];if(k==="lipo")return;
    const op=Object.assign({key:k,protocol:"",local:"",diag:"",complaint:"",tail:""},o);
    const options=optOf(k);
    if(o.apply)o.apply(op,options);
    if(op.fixedProtocol)op.protocol=o.protocol||"";
    applyRules(op, options);   /* параметры операции меняют название, описание, диагноз */
    out.push(op);});
  const hasLipo=zones.length>0;
  if(hasLipo){
    const lo=lipoOp(c,zones);
    if(lo.zone==="face"&&out.some(o=>o.zone==="face")){lo.tail="";lo.beh2=[];}  /* повязка уже описана у фейслифтинга и т.п. */
    out.push(lo);
    /* липофилинг после липосакции – жир берётся из аспирата */
    out.forEach(o=>{if(o.harvest)o.order=80+o.order/1000;});
  }
  if(c.custom)out.push({key:"custom",label:c.custom.name,name:c.custom.name,dur:0,
    complaint:c.custom.complaint,local:c.custom.local,protocol:c.custom.protocol,order:90,nord:90,zone:"custom"});
  /* два врача: сначала операции первого, затем второго – и в названии, и в описании */
  if(c.doc2)out.forEach(o=>{const two=c.ops2.has(o.key);
    if(two){o.order+=1000;o.nord=(o.nord??o.order-1000)+1000;}});
  if(c.ext)out.push({key:"ext",ext:true,label:c.ext.op||BLANK,name:c.ext.op||BLANK,code:c.ext.code,dur:c.ext.dur,
    complaint:c.ext.complaint,local:"",diag:"",protocol:"",order:5000,nord:5000,zone:"ext"});
  out.sort((a,b)=>a.order-b.order);
  let harvested=false;
  out.forEach(o=>{
    if(o.key==="custom"){o.protocolText=o.protocol;return;}
    let p=o.protocol;
    if(p.includes("{HARVEST}")){
      const h=hasLipo?(harvested?"":FAT_PREP):(harvested?"":o.harvest);
      p=h?p.replace("{HARVEST}",h):p.replace("{HARVEST}\n","");
      harvested=true;
    }
    o.protocolText=p.replace(/\{pat\}/g,c.sex==="m"?"пациента":"пациентки").replace(/\{IMPL\}/g,implText(c));
  });
  return out;
}
const anyOp=(ops,f)=>ops.some(f);
/* порядок в названии, диагнозе, жалобах – по клинической значимости (nord), в описании – по ходу операции (order) */
const byName=ops=>[...ops].sort((a,b)=>(a.nord??a.order)-(b.nord??b.order));
/* режим: при совпадении правил побеждает более «строгая» зона */
const ZONE_RANK={face:1,nose:2,jaw:2.5,breast:3,body:4,ear:5,intim:6,eyes:7,skin:8};
/* «… верхних век» + «… нижних век» → «… верхних и нижних век» */
function mergeLids(arr){
  const out=[...arr];
  for(let i=0;i<out.length;i++){
    const m=out[i]&&out[i].match(/^(.*?)\s?верхних век$/);
    if(!m)continue;
    const pre=m[1]?m[1]+" ":"";
    const j=out.findIndex((x,jj)=>jj!==i&&x===pre+"нижних век");
    if(j>=0){out[i]=pre+"верхних и нижних век";out.splice(j,1);if(j<i)i--;}
  }
  return out;
}
function opNames(ops){return byName(ops).map(o=>o.name).join(", ")||BLANK;}
function joinComplaints(ops){
  let arr=mergeLids(uniq(byName(ops).map(o=>o.complaint)));
  const AGE="эстетический дискомфорт от возрастных изменений ";
  const ages=arr.filter(s=>s.startsWith(AGE)).map(s=>s.slice(AGE.length));
  if(ages.length>1){
    const merged=AGE+mergeLids(ages).join(", ");
    const first=arr.findIndex(s=>s.startsWith(AGE));
    arr=arr.filter(s=>!s.startsWith(AGE));arr.splice(first,0,merged);
  }
  const ED="эстетический дискомфорт от ";
  if(arr.length>1&&arr[0].startsWith(ED))arr=[arr[0]].concat(arr.slice(1).map(s=>s.startsWith(ED)?s.slice(ED.length):s));
  return arr.join(", ")||(ops.some(o=>o.key==="custom")?BLANK:"эстетический дискомфорт");
}
function localText(ops){return uniq(byName(ops).map(o=>o.local)).map((s,i)=>i?ucFirst(s):s).join(" ")||BLANK;}
function tails(ops){return uniq(ops.map(o=>o.tail).filter(Boolean)).join(", ");}
function bloodLine(c){
  if(!c.blood)return '<b>Группа крови</b> '+BLANK+'; <b>резус-принадлежность</b> '+BLANK+'; <b>антиген К1 системы Kell</b> ------';
  const b=BLOOD_TXT[c.blood];
  return '<b>Группа крови</b> '+b.group+'; <b>резус-принадлежность</b> '+b.rh+'; <b>антиген К1 системы Kell</b> ------';
}
const vitalReading=(value,unit)=>value?value+" "+unit:"–";
function fillVitalSlots(text,v,units){
  return Object.entries(units).reduce((body,[key,unit])=>
    body.replace("{"+key+"} "+unit,vitalReading(v[key],unit)),text);
}
function vitalSummary(v){
  const readings=[["Температура тела",v.T,"°C"],["ЧСС",v.HR,"уд. в мин"],["АД",v.BP,"мм рт. ст"]];
  return readings.map(([label,value,unit])=>label+" "+vitalReading(value,unit)+".").join(" ");
}
function physShort(c,ops,v,postop){
  const x=c.vit[v];
  if(c.manualOnly){
    return vitalSummary(x)
      +(v==="adm"&&c.height&&c.weight?" Рост "+c.height+" см, масса тела "+c.weight+" кг.":"");
  }
  let nose="Дыхание через нос – свободное";
  if(anyOp(ops,o=>o.zone==="nose")){
    nose=postop?"Носовое дыхание затруднено (внутриносовые сплинты, фиксирующая повязка)"
      :"";
  }
  return fillVitalSlots(T.physShort,x,{HR:"уд. в мин.",BP:"мм. рт. ст.",T:"С"})
    .replace("{NOSE}; ",nose?nose+"; ":"");
}

/* Описание операции: вводная фраза («Под общей анестезией после обработки…») – только один раз */
const INTRO_RE=/^Под (?:общей|местной) анестезией,?\s*(?:в положении [^,]*?на операционном столе(?: на спине)?(?: с отведенными до угла 90 градусов руками)?,?\s*)?(?:после (?:предварительной )?(?:трехкратной )?обработки операционного поля [^,]*?(?:антисептиков|хлоргексидина),?\s*)?/;
function protocolParas(c,ops){
  const out=[];
  const intro=c.A.intro+" после трехкратной обработки операционного поля растворами антисептиков ";
  ops.forEach(o=>{
    if(o.key==="custom"||o.base===null||o.fixedProtocol){out.push(...linesOf(o.protocolText));return;}
    let paras=o.protocolText.split("\n");
    if(c.anest==="local")paras=paras.map(p=>p.replace(/^Под общей анестезией/,"Под местной анестезией"));
    if(!out.length){ if(!/^Под /.test(paras[0]))paras[0]=intro+lcFirst(paras[0]); }
    else paras[0]=ucFirst(paras[0].replace(INTRO_RE,""));
    paras.forEach(p=>out.push(p));
  });
  return out;
}

function durationMin(c,ops){let m=10;ops.forEach(o=>m+=o.dur||40);return ops.length?m:60;}
function durationStr(m){return pad(Math.floor(m/60))+" час. "+pad(m%60)+" мин.";}
function hmToMin(t){const a=t.split(":");return (+a[0])*60+(+a[1]);}
function minToHM(x){return pad(Math.floor(x/60)%24)+":"+pad(x%60);}
function hmToText(t){const a=t.split(":");return fmtTime(+a[0],+a[1]);}
function minToText(x){return fmtTime(Math.floor(x/60)%24,x%60);}
function opTimes(c,ops){
  const s=hmToMin(c.opStart);
  let e=c.opEnd?hmToMin(c.opEnd):s+durationMin(c,ops);
  if(e<s)e+=24*60;
  return {s,e,dur:e-s};
}

/* ---------- шапка + Дата/Пациент/Возраст/Врач ---------- */
function docHeader(c,date,who){
  const head=c.header;
  const organization=head.enabled?[
    ["organization","<b>"+esc(head.org||"Наименование медицинской организации "+BLANK)+"</b>"],
    ["legal-name",head.legalName?"<b>"+esc(head.legalName)+"</b>":""],
    ["address",esc(head.address)],
    ["contacts",esc(head.contacts)]
  ].filter(([,text])=>text).map(([key,text])=>PC(text).replace("<p ","<p data-doc-part=\"header-"+key+"\" ")).join("")+PB():"";
  return organization+BL('Дата:',fmtDate(date))
       + BL('Пациент:',esc((c.card?c.card+" ":"")+c.fioText))
       + BL('Возраст:',c.dob?fmtDMY(c.dob)+" ("+ageAt(c.dob,date)+")":"__.__.____ (__)")
       + BL('Врач:','<b>'+esc(who?who.name:c.doctors.map(d=>d.name).join(", "))+'</b>')
       + PB();
}
/* подпись: все оперирующие врачи (или один – who); withPhone – телефоны в экземпляре пациенту */
function signBlock(c,withPhone,who){
  return PB()
       + P('<b>Фамилия, имя, отчество врача, должность, специальность:</b>')
       + (who?[who]:c.doctors).map(d=>P(esc(d.position)+' '+esc(d.name)+(withPhone&&d.phone?' '+esc(d.phone):'')+' <b>подпись________________________________</b>')).join("");
}
/* «обратился/обратилась» – по полу пациента */
/* специальность из должности: «к врачу – челюстно-лицевому хирургу», «Рекомендации гинеколога» */
function specOf(pos,dat){const p=String(pos||"").toLowerCase();
  const L=[[/челюстно-лицев/,"челюстно-лицевому хирургу","челюстно-лицевого хирурга"],[/акушер|гинеколог/,"акушеру-гинекологу","гинеколога"],
    [/оториноларинголог|лор/,"оториноларингологу","оториноларинголога"],[/уролог/,"урологу","уролога"],[/дерматовенеролог/,"дерматовенерологу","дерматовенеролога"],
    [/пластическ/,"пластическому хирургу","пластического хирурга"],[/хирург/,"хирургу","хирурга"]];
  const m=L.find(x=>x[0].test(p));return m?(dat?m[1]:m[2]):(dat?"пластическому хирургу":"специалиста");}
const morbi=c=>c.custom?.morbi||(c.manualOnly?BLANK:T.morbi.replace("обратился/-лась",c.sex==="m"?"обратился":"обратилась").replace("пластическому хирургу",specOf(c.position,true)));
function anamLife(c){
  if(c.anamnesis)return BLmulti('АНАМНЕЗ ЖИЗНИ:',c.anamnesis.replace(/^\s*анамнез жизни\s*[:.\-–]?\s*/i,''));
  return P('<b>АНАМНЕЗ ЖИЗНИ: АЛЛЕРГОАНАМНЕЗ:</b> '+esc(c.allergy))
       + BL('ПЕРЕНЕСЕННЫЕ ЗАБОЛЕВАНИЯ:',esc(c.past))
       + BL('ХРОНИЧЕСКИЕ ЗАБОЛЕВАНИЯ:',esc(c.chronic))
       + BL('ПОСТОЯННАЯ ТЕРАПИЯ:',esc(c.therapy))
       + BL('ВРЕДНЫЕ ПРИВЫЧКИ:',esc(c.habits))
       + BL('НАСЛЕДСТВЕННОСТЬ:',esc(c.heredity));
}
function diagnosisText(records,other="",empty=BLANK){
  const entries=records.filter(Boolean).map(dxDisplay);
  if(other&&other!==BLANK)entries.push(other);
  return uniq(entries).join(", ")||empty;
}
function mainDiagnosisText(c){
  return diagnosisText([c.coding.main,...c.coding.records.filter(x=>x.role==="indication")]);
}
function diagBlock(c,heading,postop=false){
  const records=c.coding.records;
  const complications=postop?records.filter(x=>x.role==="complication"):[];
  const additional=records.filter(x=>["reason","status","history","cause"].includes(x.role));
  return P('<b>'+heading+'</b>')
    +BL('Основное заболевание:',esc(mainDiagnosisText(c)))
    +BL('Осложнения основного заболевания:',esc(diagnosisText(complications,c.compl,"–")))
    +BL('Сопутствующие заболевания:',esc(diagnosisText(records.filter(x=>x.role==="concom"),c.concom,"–")))
    +BL('Дополнительные сведения о заболевании:',additional.length?esc(diagnosisText(additional)):"нет");
}
function operationIndications(c,ops){
  const keys=new Set(ops.map(op=>op.key));
  return c.coding.records.filter(x=>keys.has(x.operation)&&["indication","primary"].includes(x.role));
}
const labsHtml=c=>c.labs
  ?linesP(c.labs.replace(/^\s*(результаты (медицинского )?обследования|проведенные обследования)\s*[:.\-–]?\s*/i,''))
  :P(BLANK);
function docShell(tag,bodyHtml,key,className=""){
  return '<div class="sheet'+(className?" "+className:"")+'" data-key="'+escAttr(key)+'"><div class="doctag">'+esc(tag)+'</div>'
       + '<div class="docbody" style="font-family:\'Times New Roman\',Times,serif;font-size:11pt;line-height:1.15;color:#000">'
       + bodyHtml + '</div></div>';
}
function treatmentPlan(c,ops,anest=c.A.plan){
  const urgency=c.custom?.urgency;
  const prefix=urgency==="urgent"?"проведение экстренного хирургического вмешательства"
    :(!c.manualOnly||urgency==="planned"?"проведение планового хирургического вмешательства":"проведение хирургического вмешательства");
  return [prefix,anest].filter(Boolean).join(" ")+" – "+opNames(ops);
}

/* ================= 0. ПЕРВИЧНЫЙ ПРИЁМ (консультация) ================= */
/* part – врач и его операции: {who, ops, diag, local, date, ext} */
function buildConsult(c,part){
  const ops=part.ops, who=part.who, D=part.date||c.dConsult||c.dop;
  let h=docHeader(c,D,who);
  h+=PC('<b>ПЕРВИЧНЫЙ ПРИЕМ</b>');
  h+=PB();
  h+=BL('ЖАЛОБЫ:',esc(part.ext?(c.ext.complaint||BLANK):joinComplaints(ops)));
  h+=BL('АНАМНЕЗ ЗАБОЛЕВАНИЯ:',ops.some(op=>op.key==="custom")?esc(morbi(c)):
    part.ext?'в течение длительного времени испытывает дискомфорт от вышеуказанных жалоб':'в течение длительного времени испытывает эстетический дискомфорт от вышеуказанных жалоб');
  h+=anamLife(c);
  h+=BL('ЛОКАЛЬНЫЙ СТАТУС:',esc(part.local));
  const own=operationIndications(c,ops);
  const main=c.coding.main;
  if(main&&!main.operation&&part===c.parts[0])own.unshift(main);
  h+=BL('Предварительный диагноз:',esc(diagnosisText(own)));
  h+=P('<b>План обследования:</b>');
  if(c.manualOnly)h+=P(BLANK);
  else T.consultPlan.forEach((t,i)=>h+=P((i+1)+'. '+esc(t)));
  h+=BL('Обоснование предварительного диагноза (диагноза при поступлении):',c.manualOnly?BLANK:T.justify);
  h+=BL('Обоснование оказания медицинской помощи в стационарных условиях, в условиях дневного стационара:',c.manualOnly?BLANK:T.inpatient);
  h+=BL('План лечения:',esc(treatmentPlan(c,ops))+'.');
  h+=signBlock(c,false,who);
  return docShell("Первичный приём (консультация)"+(c.doctors.length>1?" – "+who.name:""),h,"consult:"+part.key);
}

/* при нескольких врачах – у каждого своя консультация со своими операциями */
function buildConsults(c){return c.parts.map(p=>buildConsult(c,p));}

/* ================= 1. ПЕРВИЧНЫЙ ОСМОТР ================= */
function buildPrimary(c,ops){
  const D=c.dop;
  let h=docHeader(c,D);
  h+=PC('<b>ПЕРВИЧНЫЙ ОСМОТР</b>');
  h+=PC('лечащим врачом в отделении');
  h+=PC(fmtDate(D)+' время: '+hmToText(c.tPrimary));
  h+=PB();
  h+=BL('ЖАЛОБЫ:',esc(joinComplaints(ops)));
  h+=BL('АНАМНЕЗ ЗАБОЛЕВАНИЯ:',esc(morbi(c)));
  h+=anamLife(c);
  h+=BL('СВЕДЕНИЯ О ЛИСТКЕ НЕТРУДОСПОСОБНОСТИ (ПРИ НАЛИЧИИ):','нет данных');
  h+=P('<b>ФИЗИКАЛЬНОЕ ИССЛЕДОВАНИЕ, ЛОКАЛЬНЫЙ СТАТУС:</b>');
  if(c.manualOnly)h+=P(esc(physShort(c,ops,"adm",false)));
  else{
    fillVitalSlots(T.physLong,c.vit.adm,{HR:"ударов в минуту",BP:"мм. рт. ст.",T:"(С)"})
      .replace("{H}",c.height||"___").replace("{W}",c.weight||"___")
      .split("\n").forEach(line=>h+=P(esc(line)));
  }
  h+=BL('ЛОКАЛЬНЫЙ СТАТУС:',esc(c.localAll));
  h+=diagBlock(c,'ПРЕДВАРИТЕЛЬНЫЙ ДИАГНОЗ (ДИАГНОЗ ПРИ ПОСТУПЛЕНИИ):');
  h+=BL('Обоснование предварительного диагноза (диагноза при поступлении):',c.manualOnly?BLANK:T.justify);
  h+=BL('Обоснование оказания медицинской помощи в стационарных условиях, в условиях дневного стационара:',c.manualOnly?BLANK:T.inpatient);
  h+=BL('Выполнены медицинские вмешательства:',c.manualOnly?BLANK:T.doneInterv);
  h+=BL('План обследования:',c.manualOnly?BLANK:'консультация врача – терапевта, врача - анестезиолога');
  h+=BL('План лечения:',esc(treatmentPlan(c,ops)));
  h+=BL('Назначения:',c.manualOnly?BLANK:'эластичное компрессионное бинтование нижних конечностей с целью профилактики тромбоэмболических осложнений');
  h+=signBlock(c);
  return docShell("Первичный осмотр",h,"admission");
}

/* ================= 2. ПРЕДОПЕРАЦИОННЫЙ ЭПИКРИЗ ================= */
function buildPreop(c,ops){
  const D=c.dop;
  let h=docHeader(c,D);
  h+=PC('<b>ПРЕДОПЕРАЦИОННЫЙ ЭПИКРИЗ</b>');
  h+=PC(fmtDate(D)+' время: '+hmToText(c.tPreop));
  h+=PB();
  h+=diagBlock(c,'ДИАГНОЗ:');
  h+=BLmulti('Особенности анамнеза:',c.anamnesis||historyEntries(c).join("\n")||BLANK);
  h+=BL('Наличие имплантированных медицинских изделий:',esc(c.implHist));
  h+=BL('ФИЗИКАЛЬНОЕ ИССЛЕДОВАНИЕ:',esc(physShort(c,ops,"adm",false)));
  h+=BL('ЛОКАЛЬНЫЙ СТАТУС:',esc(c.localAll));
  h+=P('<b>РЕЗУЛЬТАТЫ МЕДИЦИНСКОГО ОБСЛЕДОВАНИЯ:</b>');
  h+=labsHtml(c);
  if(!c.manualOnly)h+=BL('Дополнительные сведения:','эластичная компрессионная предоперационная терапия нижних конечностей с целью профилактики тромбоэмболических осложнений');
  h+=BL('Обоснование необходимости проведения оперативного вмешательства (операции), медицинские показания, планируемое оперативное вмешательство (операция), планируемый вид анестезиологического пособия:',
     c.manualOnly?esc([opNames(ops),c.A.preop].filter(Boolean).join(". ")):
       'на основании жалоб, сбора анамнеза, физикального и инструментального обследований, установленного диагноза планируется '+esc(treatmentPlan(c,ops,c.A.preop)));
  h+=signBlock(c);
  return docShell("Предоперационный эпикриз",h,"preop");
}

/* ================= 3. ПРОТОКОЛ ОПЕРАЦИИ ================= */
function buildProtocol(c,ops){
  const D=c.dop, ot=opTimes(c,ops);
  const endDate=eventDate(D,ot.e);
  const names=opNames(ops), impl=anyOp(ops,o=>o.implant);
  let h=docHeader(c,D);
  h+=PC('<b>ПРОТОКОЛ ОПЕРАТИВНОГО ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ)</b>');
  h+=PB();
  h+=BL('Дата и время начала оперативного вмешательства (операции):',fmtDate(D)+' '+minToText(ot.s));
  h+=BL('Дата и время окончания оперативного вмешательства (операции):',c.manualOnly&&!c.opEnd?BLANK:fmtDate(endDate)+' '+minToText(ot.e));
  h+=BL('Продолжительность оперативного вмешательства (операции):',c.manualOnly&&!c.opEnd?BLANK:durationStr(ot.dur));
  h+=BL('Наименование оперативного вмешательства (операции):',esc(ucFirst(names)));
  const codes=uniq(ops.flatMap(op=>operationCodes(c,op)));
  h+=BL('Код согласно номенклатуре медицинских услуг:',esc(codes.join(", ")||BLANK));
  h+=diagBlock(c,'ДИАГНОЗ ДО ОПЕРАТИВНОГО ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ):');
  h+=BL('Премедикация (наименование лекарственных препаратов, лекарственная форма, дозировка, способ введения):',esc(c.A.premed||BLANK));
  h+=P(bloodLine(c));
  h+=BL('иные сведения групповой принадлежности крови (при наличии):',c.manualOnly?BLANK:'нет');
  h+=BL('План оперативного вмешательства (операции):',esc(names));
  h+=P('<b>ОПИСАНИЕ ОПЕРАТИВНОГО ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ):</b>');
  c.protoLines.forEach(p=>h+=P(esc(p)));
  if(c.abxOp)h+=P('Антибиотик, введённый во время операции – '+esc(c.abxOp));
  h+=BL('Осложнения, возникшие в ходе оперативного вмешательства (операции):',
    esc(c.opComplications||"–")+(c.templateFindings.complications?" (по шаблону)":""));
  h+=BL('Использование медицинских изделий (оборудования) (эндоскопическое, лазерное, криогенное, рентгеновское, иное):',c.manualOnly?BLANK:esc(T.devices)+(anyOp(ops,o=>o.piezo)?', Piezotome CUBE':''));
  h+=BL('Подсчет операционного материала:',c.manualOnly?BLANK:'инструменты – верен предоперационному количеству, салфетки – верен предоперационному количеству');
  h+=BL('Кровопотеря во время оперативного вмешательства (операции):',esc(c.bloodLoss)+(c.templateFindings.loss?" (по шаблону)":""));
  h+=BL('Вид анестезиологического пособия:',esc(c.A.type));
  h+=diagBlock(c,'ДИАГНОЗ ПОСЛЕ ОПЕРАТИВНОГО ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ):',true);
  const implantData=[c.impl.vol,c.impl.ref,c.impl.snR,c.impl.snL].some(Boolean)
    ||(c.impl.brand&&c.impl.brand!==$("implBrand").defaultValue);
  h+=BL('Имплантированные медицинские изделия:',impl&&implantData?'силиконовые эндопротезы молочных желез '+esc(implText(c)):'–');
  h+=BL('Назначения:',c.manualOnly?BLANK:esc(T.ketorolac)+', холод на область операции, динамическое наблюдение в условиях стационара');
  h+=BL('Операционный материал, взятый для проведения морфологического исследования:',c.manualOnly?BLANK:'нет');
  h+=BL('Операционный материал направлен:',c.manualOnly?BLANK:'нет');
  h+=P('<b>ПЕРСОНАЛ, УЧАСТВУЮЩИЙ ПРИ ПРОВЕДЕНИИ ОПЕРАТИВНОГО ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ) (ФАМИЛИЯ, ИМЯ, ОТЧЕСТВО (ПРИ НАЛИЧИИ), ДОЛЖНОСТЬ, СПЕЦИАЛЬНОСТЬ, ПОДПИСЬ):</b>');
  h+=P('<b>Состав оперирующей бригады:</b>');
  h+=P('оперирующий врач: '+esc(c.doctor));
  h+=P('ассистирующий врач: '+esc(c.assistant));
  if(c.doc2){
    h+=P('оперирующий врач: '+esc(c.doc2.name));
    if(c.doc2.assistant&&c.doc2.assistant!=="------")h+=P('ассистирующий врач: '+esc(c.doc2.assistant));
  }
  if(c.ext){
    h+=P('оперирующий врач: '+esc(c.ext.name)+', '+esc(lcFirst(c.ext.position)));
    if(c.ext.asst)h+=P('ассистирующий врач: '+esc(c.ext.asst));
  }
  h+=P('операционная медицинская сестра: '+esc(c.nurse));
  if(c.anest!=="local"&&(!c.manualOnly||c.anest||c.anesth!==BLANK||c.anesNurse!==BLANK)){
    h+=P('<b>Состав бригады анестезиологии-реанимации:</b>');
    h+=P('врач-анестезиолог-реаниматолог: '+esc(c.anesth));
    h+=P('медицинская сестра-анестезист: '+esc(c.anesNurse));
  }
  return docShell("Протокол операции",h,"operation");
}

/* ================= 4. ОСМОТРЫ ЛЕЧАЩИМ ВРАЧОМ ================= */
/* kind: eve – вечер дня операции; mid – промежуточное утро; final – утро выписки; day – единственный осмотр (одним днём) */
const anyDress=ops=>anyOp(ops,o=>o.dress);
function postopLocal(c,ops,withDressing){
  if(c.manualOnly)return BLANK;
  const t=tails(ops);
  return 'п/о область без особенностей, чувствительна при пальпации, с умеренным отеком'+(t?', '+t:'')
       + (withDressing&&anyDress(ops)?', '+T.dressing:'');
}
function examBlock(c,ops,date,time,kind){
  const morning=kind==="mid"||kind==="final";
  let h=docHeader(c,date);
  h+=PC('<b>ОСМОТР ЛЕЧАЩИМ ВРАЧОМ</b>');
  h+=PC(fmtDate(date)+' время: '+hmToText(time));
  h+=PB();
  h+=BL('Жалобы:',c.manualOnly?BLANK:'слабость, чувствительность в области проведенного хирургического вмешательства');
  h+=BL('Анамнез заболевания (дополнения к анамнезу):',(c.manualOnly?'Проведено хирургическое вмешательство – ':'в течение длительного времени испытывает эстетический дискомфорт от вышеуказанных жалоб, в плановом порядке проведено хирургическое вмешательство – ')+esc(opNames(ops))+' от '+fmtDate(c.dop));
  h+=BL('Анамнез жизни (дополнения к анамнезу):',c.manualOnly?BLANK:'без изменений');
  h+=P('<b>Физикальное исследование (его изменение):</b>');
  h+=P(esc(physShort(c,ops,morning?"disch":"post",true)));
  h+=BL('Локальный статус (его изменение):',esc(postopLocal(c,ops,morning)));
  h+=diagBlock(c,'ДИАГНОЗ:',true);
  h+=BL('Обоснование диагноза (при наличии дополнительных сведений):',c.manualOnly?BLANK:T.justify+', проведенных медицинских вмешательств');
  const abxIn=kind!=="final"&&c.abx?"; "+esc(c.abx):"";
  h+=BL('Назначения:',c.manualOnly?(kind!=="final"&&c.abx?esc(c.abx):BLANK):esc(T.ketorolac)+(kind==="eve"?' 3 р/д':'')+abxIn);
  h+=BL('Выполнены медицинские вмешательства:',c.manualOnly?BLANK:T.examInterv+(morning&&anyDress(ops)?', медицинская перевязка, обработка послеоперационных швов':''));
  h+=BL('План обследования (дополнения к плану):',c.manualOnly?BLANK:'консультация врача – терапевта, врача - анестезиолога');
  h+=BL('План лечения (дополнения к плану):',kind==="final"||kind==="day"
      ?'выписать на амбулаторное наблюдение и дальнейшее лечение согласно выписному эпикризу'
      :'динамическое наблюдение в условиях стационара');
  h+=signBlock(c);
  return h;
}
function buildExams(c,ops){
  return c.timeline.exams.map(x=>docShell(x.title,
    examBlock(c,ops,eventDate(c.dop,x.minute),minToHM(x.minute),x.kind),x.key));
}

function anestMeds(c){
  return [c.A.meds,c.abxOp?"антибиотик во время операции: "+c.abxOp:""].filter(Boolean).join("; ");
}
/* ================= 5. ВЫПИСНОЙ ЭПИКРИЗ (2 экземпляра) ================= */
const PAIN_SHORT="Кеторолака трометамин, таблетки 10 мг. При боли принимать внутрь по 1 таблетке. Не более 3 таблеток за сутки.";
const PAIN_LONG="Кетанов, таблетки 10 мг. При боли принимать внутрь по 1 таблетке. Не более 3 таблеток за сутки. Замену обезболивающего и схему приёма согласовать с лечащим врачом.";
/* экземпляр 1 – короткий нумерованный список */
const SHORT_REGIMEN="Режим после операции. В течение 1 месяца ограничить физические нагрузки и исключить горячие процедуры. Даты повторных осмотров и перевязок согласовать с лечащим врачом.";
function recsShort(ops){
  return [PAIN_SHORT,...uniq(ops.flatMap(o=>o.rec1||[]))];
}
/* экземпляр 2 – режим (тире) + препараты (нумерация) */
/* сон: одна строка из всех требований (голова, ноги, молочные железы); срок – самый длинный */
function sleepLine(c,ops){
  const z=k=>anyOp(ops,o=>o.zone===k);
  const gynOnly=ops.filter(o=>o.zone==="breast").every(o=>o.bandage);
  const breastF=z("breast")&&!gynOnly, head=z("face")||z("nose")||z("eyes")||z("ear")||z("jaw"), legs=anyOp(ops,o=>o.abdomen);
  if(!(head||legs||z("breast")||z("intim")))return "";
  let s="Положение во сне. Спать на спине";
  if(head)s+=" с приподнятой головой";
  if(legs)s+=(head?" и":" с")+" полусогнутыми ногами";
  if(breastF)s+=", без опоры на грудь. Можно использовать подушку для беременных";
  else if(z("ear"))s+=". Можно использовать дорожную подушку для шеи";
  const dur=z("face")?"3 недели":(z("breast")||z("ear")||z("intim")?"2–3 недели":"2 недели");
  return s+". Продолжительность — "+dur+".";
}
function recsBehavior(c,ops){
  const z=k=>anyOp(ops,o=>o.zone===k), implant=anyOp(ops,o=>o.implant);
  const out=[];
  const sl=sleepLine(c,ops); if(sl)out.push(sl);
  const period=anyOp(ops,o=>o.long)?"6 недель":"1 месяц";
  out.push(implant
    ?"Физические нагрузки. В течение "+period+" ограничить подъём тяжестей и занятия спортом. Не поднимать руки выше плеч и не нагружать грудные мышцы: избегать толкательных движений, широкого разведения рук, подтягиваний и вождения автомобиля. Прогулки разрешены."
    :"Физические нагрузки. В течение "+period+" ограничить подъём тяжестей и занятия спортом.");
  out.push("Тепловые процедуры и бассейн. В течение "+period+" избегать пребывания на солнце, не посещать бани, сауны, хаммамы, солярии и бассейны. Не принимать горячие ванны.");
  let extra=uniq([...ops].sort((a,b)=>(ZONE_RANK[a.zone]||9)-(ZONE_RANK[b.zone]||9)).flatMap(o=>o.beh2||[]));
  if(anyOp(ops,o=>o.bandage))extra=extra.filter(s=>!/^Компрессионное бельё\./.test(s));  /* гинекомастия: бандаж вместо белья */
  extra.forEach(t=>out.push(t));
  out.push("Повторный осмотр. Согласовать дату с лечащим врачом и записаться через регистратуру или по телефону."
    +(z("breast")?" Плановые осмотры через 7 дней, 14 дней, 30 дней, 3 месяца и 6 месяцев после операции.":""));
  if(c.phone&&!c.doc2)out.push("Телефон лечащего врача — "+c.phone+".");
  return uniq(out);
}
function recsMeds(ops){
  return [PAIN_LONG,...uniq(ops.flatMap(o=>o.med2||[]))];
}
function stayLines(c,D,Dend,days){
  let h=BL('Наименование медицинской организации ОГРН:',
    c.header.enabled?esc([c.header.legalName||c.header.org,c.header.ogrn].filter(Boolean).join(" ")||BLANK):BLANK);
  h+=BL('Наименование отделения (структурного подразделения):',esc(c.custom?.dept||(c.manualOnly?BLANK:T.dept)));
  h+=P('<b>Поступил:</b> '+(c.overnight?'<u>в стационар - 1</u>, в дневной стационар - 2':'в стационар - 1, <u>в дневной стационар - 2</u>'));
  h+=P('<b>Период нахождения в стационаре:</b> с '+fmtDate(D)+' время: '+hmToText(c.tPrimary)+' по '+fmtDate(Dend)+' время: '+hmToText(c.tDisch));
  h+=BL('Количество дней нахождения в медицинской организации:',String(days));
  h+=P('<b>Исход госпитализации:</b> <u>выписан - 1</u>, в том числе в дневной стационар - 2, в стационар - 3.');
  h+=BL('Результат госпитализации:',c.manualOnly?BLANK:'выздоровление - 1, <u>улучшение - 2</u>, без перемен - 3, ухудшение - 4.');
  h+=BL('Форма оказания медицинской помощи:',c.custom?.urgency==="urgent"?'плановая - 1, <u>экстренная - 2</u>'
    :c.manualOnly&&!c.custom.urgency?BLANK:'<u>плановая - 1</u>, экстренная - 2');
  return h;
}
function admissionState(c,ops){
  return P('<b>СОСТОЯНИЕ ПРИ ПОСТУПЛЕНИИ:</b>')
       + BL('ЖАЛОБЫ:',esc(joinComplaints(ops)))
       + BL('АНАМНЕЗ ЗАБОЛЕВАНИЯ:',esc(morbi(c)))
       + anamLife(c)
       + P(esc(physShort(c,ops,"adm",false)))
       + BL('Локальный статус:',esc(c.localAll));
}
function dischargeState(c,ops){
  if(c.custom?.post||c.manualOnly)return P('<b>СОСТОЯНИЕ ПРИ ВЫПИСКЕ:</b>')
    +P(esc(physShort(c,ops,"disch",true)))+(c.custom?.post?linesP(c.custom.post):P(BLANK));
  return P('<b>СОСТОЯНИЕ ПРИ ВЫПИСКЕ:</b>')
       + BL('Жалобы:','на умеренную боль в области проведенного хирургического вмешательства')
       + P(esc(physShort(c,ops,"disch",true)))
       + BL('Локальный статус:',esc(postopLocal(c,ops,c.overnight)));
}
function buildDischarge(c,ops,copyNum){
  const D=c.dop, Dend=eventDate(D,c.timeline.discharge), days=dayOffset(c.timeline.discharge)+1, full=copyNum===1;
  const opLine=esc(opNames(ops))+' от '+fmtShort(D)+' г. '+esc(c.A.short);
  let h=docHeader(c,Dend);
  h+=PC('<b>ВЫПИСНОЙ ЭПИКРИЗ</b>');
  h+=PB();
  h+=stayLines(c,D,Dend,days);
  if(full){
    h+=BL('Дополнительные сведения о пациенте и госпитализации:','нет');
    h+=diagBlock(c,'ЗАКЛЮЧИТЕЛЬНЫЙ КЛИНИЧЕСКИЙ ДИАГНОЗ:',true);
  }else{
    h+=PB();
    h+=BL('ЗАКЛЮЧИТЕЛЬНЫЙ КЛИНИЧЕСКИЙ ДИАГНОЗ:',esc(mainDiagnosisText(c)));
    const concom=diagnosisText(c.coding.records.filter(x=>x.role==="concom"),c.concom);
    if(concom!==BLANK&&concom!=="нет")h+=BL('Сопутствующий:',esc(concom));
  }
  h+=PB();
  h+=admissionState(c,ops);
  h+=P('<b>'+(full?'ПРОВЕДЕННЫЕ ОБСЛЕДОВАНИЯ, ЛЕЧЕНИЕ, МЕДИЦИНСКАЯ РЕАБИЛИТАЦИЯ:':'РЕЗУЛЬТАТЫ МЕДИЦИНСКОГО ОБСЛЕДОВАНИЯ:')+'</b>');
  h+=labsHtml(c);
  if(full){
    h+=BL('ОСМОТРЫ ВРАЧЕЙ-СПЕЦИАЛИСТОВ, КОНСИЛИУМЫ ВРАЧЕЙ, ВРАЧЕБНЫЕ КОМИССИИ:',c.manualOnly?BLANK:T.consults);
    const meds=[anestMeds(c)];
    if(!c.manualOnly)meds.push('в условиях стационара в послеоперационный период: Sol. Ketorolaci 30,0 mg/ml – 2,0 при боли');
    if(c.abx)meds.push('назначенный в стационаре антибиотик – '+c.abx);
    h+=BL('ПРИМЕНЕНИЕ ЛЕКАРСТВЕННЫХ ПРЕПАРАТОВ (ВКЛЮЧАЯ ХИМИОТЕРАПИЮ, ВАКЦИНАЦИЮ), МЕДИЦИНСКИХ ИЗДЕЛИЙ, ЛЕЧЕБНОГО ПИТАНИЯ:',
      esc(meds.filter(Boolean).join("; ")||BLANK));
    h+=BL('ТРАНСФУЗИИ (ПЕРЕЛИВАНИЯ) ДОНОРСКОЙ КРОВИ И (ИЛИ) ЕЕ КОМПОНЕНТОВ:',c.manualOnly?BLANK:'не проводились');
    h+=BL('ОПЕРАТИВНЫЕ ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ), ВКЛЮЧАЯ СВЕДЕНИЯ ОБ АНЕСТЕЗИОЛОГИЧЕСКОМ ПОСОБИИ:',opLine);
    h+=BL('МЕДИЦИНСКИЕ ВМЕШАТЕЛЬСТВА:',c.manualOnly?BLANK:c.overnight&&anyDress(ops)?'медицинская перевязка, обработка послеоперационных швов':T.examInterv);
    h+=BL('ДОПОЛНИТЕЛЬНЫЕ СВЕДЕНИЯ:','нет');
  }else{
    h+=PB();
    h+=BL('ОПЕРАТИВНЫЕ ВМЕШАТЕЛЬСТВА (ОПЕРАЦИИ):',opLine);
  }
  h+=PB();
  h+=dischargeState(c,ops);
  h+=PB();
  h+=P('<b>'+(full?'РЕКОМЕНДОВАНО:':'РЕКОМЕНДАЦИИ:')+'</b>');
  const extRec=c.ext&&c.ext.rec?linesOf(c.ext.rec):[];
  if(extRec.length)h+=P('<b>Рекомендации '+esc(specOf(c.position))+':</b>');
  (full?c.rec1Lines:c.rec2Regimen.concat(c.rec2Treatment)).forEach(item=>{
    const text=item.kind==="med"?medicationHtml(item.t):esc(item.t);
    h+=P((item.number?item.number+". ":"- ")+text);
  });
  if(c.custom?.rec)linesOf(c.custom.rec).forEach(t=>h+=P(medicationHtml(t)));
  if(!full&&c.rehab)T.rehab.forEach((t,i)=>h+=P(i===0?'<b>'+esc(t)+'</b>':esc(t)));
  if(extRec.length){h+=P('<b>Рекомендации '+esc(specOf(c.ext.position))+':</b>');extRec.forEach(t=>h+=P(medicationHtml(t)));}
  h+=signBlock(c,!full);
  h+=PR('<b>'+fmtDate(Dend)+' '+hmToText(c.tDisch)+'</b>').replace("<p ",'<p data-doc-part="Дата и время выписки" ');
  return docShell("Выписной эпикриз – "+(full?"экземпляр 1 (в историю)":"экземпляр 2 (пациенту)"),h,"discharge:"+copyNum);
}

/* ================= шкала Каприни ================= */
const CAPRINI_FACTORS=[
  ["age41","Возраст 41–60 лет",1,"auto"],
  ["varicose","Варикозные вены",1],
  ["bmi","ИМТ > 25 кг/м²",1,"auto"],
  ["minor","Малое хирургическое вмешательство",1,"surgery"],
  ["sepsis","Сепсис (давностью до 1 мес.)",1],
  ["lung","Тяжёлое заболевание лёгких, в том числе пневмония (давностью до 1 мес.)",1],
  ["hormones","Приём оральных контрацептивов или гормонозаместительная терапия",1],
  ["pregnancy","Беременность и послеродовый период (до 1 мес.)",1],
  ["pregnancyLoss","В анамнезе: необъяснимые мертворождения, выкидыши",1],
  ["infarction","Острый инфаркт миокарда",1],
  ["heartFailure","Хроническая сердечная недостаточность (сейчас или в последний месяц)",1],
  ["bedrest","Постельный режим у нехирургического пациента",1,"bedrest"],
  ["bowel","Воспалительные заболевания толстой кишки в анамнезе",1],
  ["copd","ХОБЛ",1],
  ["swelling","Отёки нижних конечностей",1],
  ["age61","Возраст 61–74 года",2,"auto"],
  ["arthroscopy","Артроскопическая хирургия",2,"surgery"],
  ["malignancy","Злокачественное новообразование",2],
  ["laparoscopy","Лапароскопическое вмешательство (более 60 мин.)",2,"surgery"],
  ["bedrest72","Постельный режим более 72 часов",2,"bedrest"],
  ["immobilization","Иммобилизация конечности (давностью до 1 мес.)",2],
  ["centralLine","Катетеризация центральных вен",2],
  ["major","Большое хирургическое вмешательство (> 45 мин.)",2,"surgery"],
  ["age75","Возраст 75 лет и старше",3,"auto"],
  ["vte","Личный анамнез ВТЭО",3],
  ["familyVte","Семейный анамнез ВТЭО",3],
  ["leiden","Полиморфизм фактора V Лейден",3],
  ["prothrombin","Полиморфизм гена протромбина (фактор II, 20210A)",3],
  ["homocysteine","Гипергомоцистеинемия",3],
  ["hit","Гепарин-индуцированная тромбоцитопения",3],
  ["cardiolipin","Повышенный уровень антител к кардиолипину",3],
  ["lupus","Волчаночный антикоагулянт",3],
  ["thrombophilia","Другие врождённые или приобретённые тромбофилии",3],
  ["stroke","Инсульт (давностью до 1 мес.)",5],
  ["arthroplasty","Эндопротезирование крупных суставов",5,"surgery"],
  ["fracture","Перелом костей конечности или таза",5],
  ["spinal","Травма спинного мозга (давностью до 1 мес.)",5]
];
const CAPRINI_RISK=[
  [1,"очень низкий"],[2,"низкий"],[4,"умеренный"],[Infinity,"высокий"]
];
const capriniTotal=score=>score+" "+plural(score,"балл","балла","баллов");
function capriniAssessment(c){
  const years=c.dob?ageAt(c.dob,c.dop):-1;
  const age=years>=0&&years<130?years:null;
  const height=Number(c.height), weight=Number(c.weight);
  const ratio=weight*10000/(height*height);
  const bmi=height>0&&weight>0&&Number.isFinite(ratio)?ratio:null;
  const checked=[...$("capriniFactors").querySelectorAll("input:checked")].map(input=>input.value);
  const selected=new Set(checked.concat(val("capriniSurgery")));
  if(age>=75)selected.add("age75");
  else if(age>=61)selected.add("age61");
  else if(age>=41)selected.add("age41");
  if(bmi>25)selected.add("bmi");
  const score=CAPRINI_FACTORS.reduce((sum,[id,,points])=>sum+(selected.has(id)?points:0),0);
  const risk=CAPRINI_RISK.find(([max])=>score<=max)[1];
  const missing=[age===null?"возраст":"",bmi===null?"ИМТ":""].filter(Boolean);
  return {age,bmi,selected,score,risk,missing};
}
function showCaprini(result){
  const {age,bmi,selected,score,risk}=result;
  const agePoints=selected.has("age75")?3:selected.has("age61")?2:selected.has("age41")?1:0;
  $("capriniAuto").textContent=[
    age===null?"Возраст не указан":"Возраст "+age+" "+yearsWord(age)+" (+"+agePoints+")",
    bmi===null?"ИМТ не рассчитан":"ИМТ "+bmi.toLocaleString("ru-RU",{maximumFractionDigits:2})+" (+"+(selected.has("bmi")?1:0)+")"
  ].join(" · ");
  setMeta("mCaprini",result.missing.length?"Данные неполные":capriniTotal(score)+" · "+risk,score>0);
}
function buildCaprini(c,result){
  const paragraph=(html,style="")=>'<p style="margin:0 0 4pt;font-size:9.5pt;line-height:1.15;'+style+'">'+html+'</p>';
  const factorTable=factors=>{
    const cells=(name,points,header)=>'<tr>'+[name,points].map((value,i)=>{
      const tag=header?"th":"td";
      return '<'+tag+' style="border:1px solid #444;padding:1px 5px;width:'+(i?13:87)+'%;'+(i?"text-align:center;":"")+'">'+value+'</'+tag+'>';
    }).join("")+'</tr>';
    return '<table class="caprini-table" style="border-collapse:collapse;table-layout:fixed;width:100%;font-size:9.5pt;line-height:1.15">'
      +'<thead>'+cells("Критерий","Баллы",true)+'</thead><tbody>'
      +factors.map(([id,label,points])=>cells(result.selected.has(id)?"<b>✓ "+esc(label)+"</b>":esc(label),String(points),false)).join("")
      +'</tbody></table>';
  };
  const intro=paragraph("<b>ШКАЛА КАПРИНИ (CAPRINI)</b>","text-align:center;")
    +paragraph("<b>Оценка риска развития венозных тромбоэмболических осложнений у пациентов хирургического профиля</b>","text-align:center;")
    +paragraph("Оригинальное название – Caprini score (Caprini Risk Assessment Model).")
    +paragraph("Категории риска по бланку: 0–1 балл – очень низкий (0,5%). 2 балла – низкий (1,5%). 3–4 балла – умеренный (3%). От 5 баллов – высокий (6%).");
  const total=paragraph("<b>Итог по баллам: "+capriniTotal(result.score)+"</b>","margin-top:8pt;font-size:11pt;")
    +paragraph("Риск ВТЭО по учтённым факторам – "+result.risk+".")
    +paragraph("✓ – критерий учтён. Неотмеченные факторы не включены в сумму.")
    +(result.missing.length?paragraph("Нет данных для расчёта: "+result.missing.join(", ")+"."):"");
  const layout='<table class="caprini-layout" role="presentation" style="border-collapse:collapse;table-layout:fixed;width:100%;"><tbody><tr>'
    +'<td style="width:50%;vertical-align:top;padding-right:8pt;">'+intro+factorTable(CAPRINI_FACTORS.slice(0,22))+'</td>'
    +'<td style="width:50%;vertical-align:top;padding-left:8pt;">'+factorTable(CAPRINI_FACTORS.slice(22))+total+'</td></tr></tbody></table>';
  return docShell("Шкала Каприни",docHeader(c,c.dop)+layout,"caprini","caprini-sheet");
}

/* ================= назначения: что предложено по операциям, что врач снял или добавил ================= */
const recState={off:new Set(),on:new Set(),edits:new Map(),custom:[],next:0};
const DKEY_ALIAS={"кеторолака":"кетанов","тобрамицин":"тобрадекс","повидон-йод":"бетадин"};
const recTextKey=t=>normKey(t).replace(/\s+/g," ").replace(/[.;]+$/,"");
const recKey=(t,kind)=>kind+":"+recTextKey(t);
const DEXAMETHASONE_KEY=recKey(DEXAMETHASONE,"med");
const HYPOTHIAZIDE_KEY=recKey(HYPOTHIAZIDE,"med");
const DISCHARGE_ABX_KEY="discharge-antibiotic";
function medicationHtml(text){
  const separator=text.search(/\.(?=\s|$)|,\s+(?=(?:принимать|принять|наносить|закапывать|распылять|обрабатывать|вводить|ввести|закладывать|развести|применять)\s)/iu);
  const end=separator<0?text.length:separator+1;
  const heading=text.slice(0,end);
  const hasForm=/(?:^|[ ,])(?:таблетк[аи]|капсул[аы]|раствор|крем|мазь|гель|капли|спрей|порошок|суспензия|масло)(?=\s|[,.]|$)/iu;
  const hasStrength=/\d\s*(?:мг|мкг|г|мл|%|МЕ)(?=[\s.,/]|$)/u;
  if(!hasForm.test(heading)&&!hasStrength.test(heading))return esc(text);
  return "<b>"+esc(heading)+"</b>"+esc(text.slice(end));
}
function recFamily(x){
  const text=recTextKey(x.t);
  if(x.kind==="beh")return text.split(/\.\s|\s+[–—-]\s+/)[0];
  if(/^(обработка|орошение|промывание|полоскание|холод)\s/.test(text))return text.split(/\s+[–—-]\s+/)[0];
  const name=text.split(/[\s,;(]/)[0];
  return DKEY_ALIAS[name]||name;
}
function mergeRecs(rows){
  const merged=new Map();
  rows.forEach(x=>{
    const key=recKey(x.t,x.kind), previous=merged.get(key);
    if(previous)previous.targets=[...new Set(previous.targets.concat(x.targets))];
    else merged.set(key,{...x,key});
  });
  return [...merged.values()];
}
const REC_CATALOG=mergeRecs(REC_LIB.map(x=>({...x,targets:x.kind==="med"?[1,2]:[2]})).concat(
  [{t:PAIN_SHORT,kind:"med",targets:[1]},{t:PAIN_LONG,kind:"med",targets:[2]}],
  Object.values(OPS).concat(LIPO).flatMap(o=>
    (o.rec1||[]).map(t=>({t,kind:"med",targets:[1]}))
      .concat((o.med2||[]).map(t=>({t,kind:"med",targets:[2]})),
        (o.beh2||[]).map(t=>({t,kind:"beh",targets:[2]}))))
)).sort((a,b)=>a.t.localeCompare(b.t,"ru"));
const REC_BY_KEY=new Map(REC_CATALOG.map(x=>[x.key,x]));
function recModel(c,ops){
  const dischargeAntibiotic=ops.length||c.abxOut
    ?[{key:DISCHARGE_ABX_KEY,t:c.abxOut||ABX_OUT[0][0],kind:"med",targets:[1,2]}]:[];
  const auto=ops.length&&!c.manualOnly?mergeRecs([
    {t:SHORT_REGIMEN,kind:"beh",targets:[1]},
    ...recsShort(ops).map(t=>({t,kind:"med",targets:[1]})),
    ...recsBehavior(c,ops).map(t=>({t,kind:"beh",targets:[2]})),
    ...recsMeds(ops).map(t=>({t,kind:"med",targets:[2]}))
  ]):[];
  const has=new Set(auto.map(x=>x.key));
  const added=[...recState.on].map(k=>REC_BY_KEY.get(k)).filter(x=>x&&!has.has(x.key));
  const rows=dischargeAntibiotic.concat(auto,added,recState.custom).map(x=>({...x,...recState.edits.get(x.key)}));
  const active=rows.filter(x=>!recState.off.has(x.key)&&(x.key!==DISCHARGE_ABX_KEY||c.abxOut));
  const activeKeys=new Set(active.map(x=>x.key));
  const zs=new Set(ops.map(o=>o.zone));
  const suggested=c.manualOnly?[]:REC_CATALOG.filter(x=>x.z&&!has.has(x.key)&&!recState.on.has(x.key)
    &&(x.z==="all"||x.z.some(z=>zs.has(z))));
  const variants=new Map();
  active.forEach(x=>x.targets.forEach(target=>{
    const key=target+":"+x.kind+":"+recFamily(x);
    if(!variants.has(key))variants.set(key,new Set());
    variants.get(key).add(recTextKey(x.t));
  }));
  const conflicts=[...new Set([...variants].filter(([,v])=>v.size>1).map(([key])=>key.split(":").slice(2).join(":")))];
  const discharge=eventDate(c.dop,c.timeline.discharge);
  function instructions(x){
    const base=x.t.replace(/[.;]+$/,"")+".";
    if(x.key===DEXAMETHASONE_KEY&&/^Дексаметазон(?=[, .]|$)/iu.test(x.t)){
      const start=fmtDMY(addDays(discharge,1));
      return base+" Первый приём – "+start+". Продолжительность курса – 3 дня.";
    }
    if(x.key===HYPOTHIAZIDE_KEY&&/^Гипотиазид(?=[, .]|$)/iu.test(x.t)){
      const dates=[0,2,4].map(days=>fmtDMY(addDays(discharge,days)));
      return base+" Даты приёма – "+joinRu(dates)+".";
    }
    return x.t;
  }
  const get=(target,kind)=>active.filter(x=>x.kind===kind&&x.targets.includes(target));
  const medications1=get(1,"med");
  const antibiotic=medications1[0]?.key===DISCHARGE_ABX_KEY?medications1.shift():null;
  const numbered=list=>{
    const seen=new Set();
    return list.map(x=>({...x,t:instructions(x)})).filter(x=>{
      const text=normKey(x.t);
      if(seen.has(text))return false;
      seen.add(text);
      return true;
    }).map((x,i)=>({...x,number:i+1}));
  };
  const ex1=numbered([...(antibiotic?[antibiotic]:[]),...get(1,"beh"),...medications1]);
  const med=numbered(get(2,"med"));
  return {rows,active,activeKeys,suggested,conflicts,instructions,ex1,med,
    beh:get(2,"beh").map(x=>({...x,t:instructions(x)})),count:active.length};
}
const recAddButton=(x,label)=>'<button type="button" class="qchip add" data-add="'+escAttr(x.key)+'" title="'+escAttr(x.t)+'">+ '+esc(label)+'</button>';
function renderRecCatalog(m){
  const words=normKey(val("recSearch")).replace(/ё/g,"е").split(/\s+/).filter(Boolean);
  const search=x=>normKey((x.label||"")+" "+x.t).replace(/ё/g,"е");
  const active=new Set(m.active.map(x=>x.key));
  const items=REC_CATALOG.filter(x=>!active.has(x.key)&&words.every(w=>search(x).includes(w)));
  $("recCatalog").innerHTML=items.map(x=>recAddButton(x,x.label||x.t)).join("")||'<p class="hint">Совпадений нет</p>';
}
function renderRecs(c,ops){
  const m=recModel(c,ops);
  const focus=document.activeElement;
  const focusedKey=focus?.dataset.rk||focus?.dataset.edit;
  const numbers=[m.ex1,m.med].map(list=>new Map(list.map(x=>[x.key,x.number])));
  $("recMed").innerHTML=m.rows.map(x=>{
    const selected=m.activeKeys.has(x.key);
    const positions=x.kind==="med"?numbers.map(map=>map.get(x.key)).filter(Boolean):[];
    const distinctNumbers=[...new Set(positions)];
    const numberText=distinctNumbers.map(n=>"№"+n).join(" / ");
    const destinations=x.targets.map(target=>{
      const title=target===1?"В историю":"Пациенту";
      const number=numbers[target-1].get(x.key);
      return number&&distinctNumbers.length>1?title+" №"+number:title;
    }).join(" · ");
    const text=m.instructions(x);
    return '<div class="recrow'+(recState.off.has(x.key)?' off':'')+'"><label class="rec-check">'
      +'<input type="checkbox" data-rk="'+escAttr(x.key)+'" aria-label="'+escAttr(text)+'"'+(selected?' checked':'')+'>'
      +'<span class="rc" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5 10 17 19 7"/></svg></span>'
      +(numberText?'<span class="rx-number" title="'+escAttr(destinations)+'">'+numberText+'</span>':'')
      +'<span class="rt">'+(x.kind==="med"?medicationHtml(text):esc(text))+'<small>'+destinations+'</small></span></label>'
      +'<button type="button" class="rx" data-edit="'+escAttr(x.key)+'" aria-label="Изменить назначение">⋯</button></div>';
  }).join("")
    ||'<div class="hint">Добавьте назначение из каталога или введите свою строку.</div>';
  if(focusedKey){
    const replacement=[...$("recMed").querySelectorAll("input[data-rk],button[data-edit]")].find(el=>el.tagName===focus.tagName&&(el.dataset.rk||el.dataset.edit)===focusedKey);
    replacement?.focus({preventScroll:true});
  }
  $("recSug").innerHTML=m.suggested.map(x=>recAddButton(x,x.label||x.t)).join("")||(c.manualOnly?"":'<span class="hint">Все предложения добавлены</span>');
  $("recConflicts").textContent=m.conflicts.map(x=>"Сверьте варианты назначения: "+x).join(" · ");
  $("recCount").textContent=m.count+" "+plural(m.count,"пункт","пункта","пунктов");
  const selected=[c.abxOp,c.abx,m.activeKeys.has(DISCHARGE_ABX_KEY)].filter(Boolean).length;
  $("abxSummary").textContent=selected?selected+" заполнено":"";
  renderRecCatalog(m);
}
function startRecEdit(x){
  $("recEditForm").dataset.key=x.key;
  $("recEditText").value=x.t;
  $("recEditHistory").checked=x.targets.includes(1);
  $("recEditPatient").checked=x.targets.includes(2);
  $("recEditor").showModal();
  $("recEditText").focus();
}
$("recEditCancel").addEventListener("click",()=>$("recEditor").close());
$("recEditForm").addEventListener("submit",e=>{
  e.preventDefault();
  const t=val("recEditText");
  const targets=[["recEditHistory",1],["recEditPatient",2]].filter(([id])=>$(id).checked).map(([,n])=>n);
  if(!t||!targets.length){toast("Укажите текст и хотя бы один экземпляр","warn");return;}
  recState.edits.set(e.currentTarget.dataset.key,{t,targets});
  $("recEditor").close();
  schedule();
});
$("recBox").addEventListener("change",e=>{
  const k=e.target.dataset.rk;
  if(!k)return;
  if(e.target.checked){
    if(k===DISCHARGE_ABX_KEY&&!val("abxOut"))$("abxOut").value=ABX_OUT[0][0];
    recState.off.delete(k);
  }else recState.off.add(k);
  schedule();
});
$("recBox").addEventListener("click",e=>{
  const a=e.target.closest("[data-add]");
  if(a){
    const k=a.dataset.add;
    recState.on.add(k);
    recState.off.delete(k);
    schedule();
    return;
  }
  const edit=e.target.closest("button[data-edit]");
  if(edit){
    if(edit.dataset.edit===DISCHARGE_ABX_KEY){jumpToField("abxOut");return;}
    const {c,ops}=prepare(), x=recModel(c,ops).rows.find(r=>r.key===edit.dataset.edit);
    if(x)startRecEdit(x);
  }
});
$("abxOut").addEventListener("input",()=>recState.off.delete(DISCHARGE_ABX_KEY));
function addCustomRec(){
  const t=val("recNew"); if(!t)return;
  const kind=$("recNewKind").value;
  recState.custom.push({key:"custom:"+ ++recState.next,kind,t,targets:kind==="med"?[1,2]:[2]});
  $("recNew").value=""; schedule(); $("recNew").focus();
}
$("recAdd").addEventListener("click",addCustomRec);
$("recNew").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();addCustomRec();}});
$("recSearch").addEventListener("input",()=>{
  const {c,ops}=prepare();
  renderRecCatalog(recModel(c,ops));
});
[["abxOpQ","abxOp",ABX_IN],["abxInQ","abx",ABX_IN],["abxOutQ","abxOut",ABX_OUT]].forEach(([q,id,options])=>{
  $(q).innerHTML=options.map(([v,l])=>'<button type="button" class="qchip" data-v="'+escAttr(v)+'">'+esc(l)+'</button>').join("");
  $(q).addEventListener("click",e=>{
    const b=e.target.closest(".qchip"); if(!b)return;
    $(id).value=b.dataset.v;
    if(id==="abxOut")recState.off.delete(DISCHARGE_ABX_KEY);
    schedule();
    $(id).focus();
  });
});
function resetRecState(){
  recState.off.clear();
  recState.on.clear();
  recState.edits.clear();
  recState.custom.length=0;
}

/* ================= клиническое кодирование ================= */
const DX_ROLES={
  primary:"Основной диагноз",concom:"Сопутствующий диагноз",complication:"Осложнение",
  reason:"Причина обращения",status:"Статус",history:"Анамнез",cause:"Внешняя причина",indication:"Показание к операции"
};
const ICD_RU={system:"МКБ-10 РФ",version:"версия не указана",oid:"1.2.643.5.1.13.13.11.1005"};
const SERVICE_RU={system:"Номенклатура медицинских услуг РФ",version:"версия не указана",oid:"1.2.643.5.1.13.13.11.1070"};
const SERVICE_SOURCE="https://mrik-fmba.ru/images/files/docs/normativna%20baza%20oms/Prikazy%20Minzdrava/Prikaz%20Minzdrava%20Rossii%20ot%2013.10.2017%20N%20804n.pdf";
const SERVICE_EDITION="Приказ № 804н, ред. 24.09.2020, с изм. 26.10.2022";
const VERIFIED_SERVICES={
  blef_up:"A16.26.111.001",blef_low:"A16.26.111.003",blef_low_myo:"A16.26.111.005",
  blef_trans:"A16.26.111.008",rhino:"A16.08.066",rhino_rev:"A16.01.004.002",
  reduction:"A16.20.085.009",mastopexy:"A16.20.085.012",mastopexy_circ:"A16.20.085.010",
  mastopexy_cv:"A16.20.085.011",endobrow:"A16.30.058.005",platysma_med:"A16.30.058.008",
  septo:"A16.08.013",vasotomy:"A16.08.010.001",hernia:"A16.30.002",abdomino:"A16.30.008",
  brachio:"A16.01.035.003",labioplasty:"A16.20.067",otoplasty:"A16.25.021.001",
  teeth:"A16.07.024",chin_impl_rem:"A16.30.026",
  impl_removal:"A16.30.026",bsso:"A16.07.027",
  lipofill_eye:"A16.01.036.001",lipofill_face:"A16.01.036.001",lipofill_breast:"A16.01.036.001",
  lipofill_labia:"A16.01.036.001",lipofill_glut:"A16.01.036.001"
};
const SERVICE_NAMES={
 "A16.26.111.001":"Чрескожная пластика верхних век без пересадки тканей",
 "A16.26.111.003":"Подресничная пластика нижних век с кожным лоскутом",
 "A16.26.111.005":"Подресничная пластика нижних век с миопексией",
 "A16.26.111.008":"Трансконъюнктивальная пластика нижних век",
 "A16.08.066":"Риносептопластика","A16.01.004.002":"Ревизия послеоперационной раны под наркозом",
 "A16.20.085.009":"Редукционная маммопластика с Т-образным доступом",
 "A16.20.085.010":"Периареолярная мастопексия","A16.20.085.011":"Периареолярная и вертикальная мастопексия",
 "A16.20.085.012":"Мастопексия с Т-образным доступом","A16.30.058.005":"Эндоскопическая пластика мягких тканей лба",
 "A16.30.058.008":"Пластика мягких тканей передних отделов шеи","A16.30.058.009":"Пластика мягких тканей боковых отделов шеи",
 "A16.30.058.013":"Пликация мягких тканей боковых отделов лица",
 "A16.08.013":"Септопластика","A16.08.010.001":"Подслизистая вазотомия нижних носовых раковин",
 "A16.30.002":"Оперативное лечение пупочной грыжи","A16.30.008":"Абдоминопластика",
 "A16.01.035.003":"Иссечение кожи и клетчатки верхней конечности","A16.20.067":"Резекция малых половых губ",
 "A16.25.021.001":"Пластика оттопыренных ушных раковин","A15.03.011":"Снятие шины с одной челюсти",
 "A16.07.024":"Удаление ретинированного, дистопированного или сверхкомплектного зуба",
 "A16.30.026":"Удаление импланта или трансплантата","A16.07.027":"Остеотомия челюсти",
 "A16.01.036.001":"Липофилинг","A16.01.034.001":"Вакуумная аспирация подкожной жировой клетчатки",
 "A16.01.034.008":"Удаление подкожно-жировой клетчатки в области шеи",
 "A16.01.034.009":"Удаление подкожно-жировой клетчатки в области лица",
 "A16.20.085.001":"Подгрудный доступ, эндопротез под железой","A16.20.085.002":"Подгрудный доступ, эндопротез под мышцей",
 "A16.20.085.005":"Периареолярный доступ, эндопротез под железой","A16.20.085.006":"Периареолярный доступ, эндопротез под мышцей",
 "A22.01.002":"Лазерная шлифовка кожи","A16.21.027":"Коррекция гинекомастии",
 "A16.01.023":"Иссечение рубцов кожи","A16.01.031.001":"Устранение рубцовой деформации местными тканями",
 "A16.20.028.002":"Операции при опущении задней стенки влагалища","A16.20.030":"Восстановление вульвы и промежности",
 "A16.30.069":"Снятие послеоперационных швов (лигатур)","A16.07.013":"Отсроченный кюретаж лунки удалённого зуба",
 "A15.01.001":"Повязка при нарушении целостности кожи"
};
const ICD_REFERENCE_VERSION="М001, выгрузка ТФОМС от 14.04.2021";
const ICD_REFERENCE_SOURCE="https://www.fomsrt.ru/files2/MKB_2021_04_14.zip";
const ICD_REFERENCE={
  "B95":"Стрептококки и стафилококки как причина болезней, КДР",
  "D17":"Доброкачественное новообразование жировой ткани",
  "E03.8":"Другие уточненные гипотиреозы",
  "E03.9":"Гипотиреоз неуточненный",
  "E06.3":"Аутоиммунный тиреоидит",
  "E65":"Локализованное отложение жира",
  "E88.1":"Липодистрофия, не классифицированная в других рубриках",
  "F17.2":"Синдром зависимости, вызванный употреблением табака",
  "F64.0":"Транссексуализм",
  "G50.8":"Другие поражения тройничного нерва",
  "G51.0":"Паралич Белла",
  "G51.8":"Другие поражения лицевого нерва",
  "G97.8":"Другие нарушения нервной системы после медицинских процедур",
  "H02.1":"Энтропион века",
  "H02.2":"Лагофтальм",
  "H02.3":"Блефарохалазис",
  "H02.4":"Птоз века",
  "H02.5":"Другие болезни, нарушаюшие функцию века",
  "H02.8":"Другие уточненные болезни века",
  "H04.1":"Другие болезни слезной железы",
  "H04.2":"Эпифора",
  "H11.4":"Другие конъюнктивальные васкулярные болезни и кисты",
  "H16.2":"Кератоконъюнктивит",
  "H53.1":"Субъективные зрительные расстройства",
  "H57.8":"Другие неуточненные болезни глаза и его придаточного аппарата",
  "H61.1":"Неинфекционные болезни ушной раковины",
  "I10":"Эссенциальная [первичная] гипертензия",
  "I89.8":"Другие уточненные неинфекц.болезни лимфатич.сосудов и лимфатич. узлов",
  "J30":"Вазомоторный и аллергический ринит",
  "J30.0":"Вазомоторный ринит",
  "J30.1":"Аллергический ринит, вызванный пыльцой растений",
  "J31.0":"Хронический ринит",
  "J34.2":"Смещенная носовая перегородка",
  "J34.3":"Гипертрофия носовой раковины",
  "J45":"Астма",
  "K01":"Ретенированные и импактные зубы",
  "K01.0":"Ретенированные зубы",
  "K01.1":"Импактные зубы",
  "K05":"Гингивит и болезни пародонта",
  "K05.2":"Острый перикоронит",
  "K07":"Челюстно-лицевые аномалии [включая аномалии прикуса]",
  "K07.0":"Основные аномалии размеров челюстей",
  "K07.1":"Аномалии челюстно-черепных соотношений",
  "K07.2":"Аномалии соотношений зубных дуг",
  "K07.3":"Аномалии положения зубов",
  "K10.3":"Альвеолит челюстей",
  "K29":"Гастрит и дуоденит",
  "K29.3":"Хронический поверхностный гастрит",
  "K29.4":"Хронический атрофический гастрит",
  "K29.5":"Хронический гастрит неуточненный",
  "K42.9":"Пупочная грыжа без непроходимости или гангрены",
  "L30.4":"Эритематозная опрелость",
  "L57.4":"Старческая атрофия (вялость) кожи",
  "L65.0":"Телогенное выпадение волос",
  "L66":"Рубцующая алопеция",
  "L66.9":"Рубцующая алопеция неуточненная",
  "L90.5":"Рубцовые состояния и фиброз кожи",
  "L90.6":"Атрофические полосы",
  "L90.8":"Другие атрофические изменения кожи",
  "L90.9":"Атрофическое изменение кожи неуточненное",
  "L91":"Гипертрофические изменения кожи",
  "L91.0":"Келоидный рубец",
  "L98.8":"Другие уточненные болезни кожи и подкожной клетчатки",
  "M54":"Дорсалгия",
  "M62.0":"Расхождение мышцы",
  "M95.0":"Приобретенная деформация носа",
  "N62":"Гипертрофия молочной железы",
  "N64":"Другие болезни молочной железы",
  "N64.2":"Атрофия молочной железы",
  "N64.8":"Другие уточненные болезни молочной железы",
  "N64.9":"Болезнь молочной железы неуточненная",
  "N81":"Выпадение женских половых органов",
  "N81.2":"Неполное выпадение матки и влагалища",
  "N81.6":"Ректоцеле",
  "N81.8":"Другие формы выпадения женских половых органов",
  "N84.0":"Полип тела матки",
  "N89.8":"Другие невоспалительные болезни влагалища",
  "N90.5":"Атрофия вульвы",
  "N90.6":"Гипертрофия вульвы",
  "N90.8":"Другие уточненные невоспалительные болезни вульвы и промежности",
  "N95.2":"Постменопаузный атрофический вагинит",
  "Q17.5":"Выступающее ухо",
  "Q30.8":"Другие врожденные аномалии носа",
  "Q67.4":"Другие врожденные деформации черепа, лица и челюсти",
  "Q83.8":"Другие врожденные аномалии молочной железы",
  "R04.0":"Носовое кровотечение",
  "R20":"Нарушение кожной чувствительности",
  "R22":"Локализованное выбухание,уплотнен. или припухл.кожи и подкож.клетчатки",
  "R25.2":"Судорога и спазм",
  "R50.9":"Лихорадка неустойчивая",
  "R51":"Головная боль",
  "R52.9":"Боль неуточненная",
  "R60.0":"Локализованный отек",
  "S01.3":"Открытая рана уха",
  "S04.3":"Травма тройничного нерва",
  "S04.5":"Травма лицевого нерва",
  "T18":"Инородное тело в пищеварительном тракте",
  "T18.0":"Инородное тело во рту",
  "T81":"Осложнения процедур, не классифицированные в других рубриках",
  "T81.0":"Кровотечение и гематома, осложняющие процедуру, НКДР",
  "T81.3":"Расхождение краев операционной раны, НКДР",
  "T81.4":"Инфекция, связанная с процедурой, НКДР",
  "T81.8":"Другие осложнения процедур, не классифицированные в других рубриках",
  "T84":"Ослож.,связ-ые с внутр.ортопедическими протез.устр.,имплан. и транспл.",
  "T85":"Ослож.,связ. с др. внутр. протезными устр.,имплантатами и трансплант.",
  "T85.4":"Ослож. мех. происхождения,связ. с протезом и имплантатом молоч. железы",
  "T85.6":"Ослож. мех.происх.,связ-ое с др. уточн. внутренними протезными устр.",
  "T85.7":"Инфекция и воспал.реакция,обусл. др. внутренними протезными устройств.",
  "T85.8":"Др. ослож.,связ. с внутр. протезными устр.,имплант. и трансплант.,НКДР",
  "T90":"Последствия травм головы",
  "T90.1":"Последствия открытого ранения головы",
  "T90.2":"Последствия перелома черепа и костей лица",
  "T95.0":"Последствия термического и химическ. ожога и отморожения головы и шеи",
  "T98":"Последствия других и неуточненных воздействий внешних причин",
  "Y83":"Хир.оп.и др.проц.как пр.анор.реак.пац.или позд.осл.б/уп.о сл.нан.вр.во вр.вып.",
  "Y83.1":"Хир. операция с имплантацией искусст. внутреннего устр.",
  "Y83.4":"Др. виды восстановительной хирургии",
  "Y83.8":"Др. хир. операции",
  "Z09":"Последующее обследование после лечения состояний, не относящихся к ЗН",
  "Z09.0":"Последующее обследование после хирур.вмешательства по поводу др.сост-й",
  "Z41":"Процедуры, проводимые не с лечебными целями",
  "Z41.1":"Др.виды восстановит.хирург.вмешат-ва для устранения недост-в внешности",
  "Z42":"Последующая помощь с примен-м восстановит.хирургического вмешательства",
  "Z42.0":"Последующая помощь с примен-м восстановит.хирургии в обл.головы и шеи",
  "Z42.1":"Последующая помощь с примен-м восстановительной хирургии грудных желез",
  "Z42.9":"Послед. помощь с применением восстановительной хирургии неуточненная",
  "Z45.8":"Установка и регулировка других имплантированных приспособлений",
  "Z47":"Другие виды последующей ортопедической помощи",
  "Z47.0":"Удаление пластинки после сращения перелома и др. внутр. фиксир.устр-ва",
  "Z47.8":"Другой уточненный вид последующей ортопедической помощи",
  "Z48":"Другие виды последующей хирургической помощи",
  "Z48.0":"Уход за хирургическими повязками и швами",
  "Z48.8":"Другие уточненные виды последующей хирургической помощи",
  "Z53.2":"Процедура не выполнена из-за отказа больного по др.и неуточн. причинам",
  "Z54.0":"Состояние выздоровления после хирургического вмешательства",
  "Z71":"Обращения в учреждения здравоохр-я для получения др.консультаций НКДР",
  "Z72.0":"Употребление табака",
  "Z80":"В семейном анамнезе злокачественное новообразование",
  "Z82.4":"В семейном анамнезе ишемич.болезнь сердца и др.болезни с/сосуд.системы",
  "Z83.3":"В семейном анамнезе сахарный диабет",
  "Z88":"В личном анамнезе аллергия к лекар.ср-вам,медикаментам,биол.веществам",
  "Z88.0":"В личном анамнезе аллергия к пенициллину",
  "Z88.4":"В личном анамнезе аллергия к анестезирующему средству",
  "Z88.6":"В личном анамнезе аллергия к аналгезирующему средству",
  "Z90.1":"Приобретенное отсутствие молочной железы (молочных желез)",
  "Z90.4":"Приобретенное отсутствие других отделов пищеварительного тракта",
  "Z91.0":"В личном анамнезе аллергия к др.в-вам,помимо лекар.ср-в и биол.веществ",
  "Z91.1":"В личном анамнезе невыполнение лечебных процедур и несоблюдение режима",
  "Z92.4":"В личном анамнезе серьезная операция, НКДР",
  "Z96.5":"Наличие имплантатов зубов и челюсти",
  "Z96.7":"Наличие имплантатов других костей и сухожилий",
  "Z97.5":"Наличие (внутриматочного) контрацептивного средства",
  "Z98.8":"Другие уточненные послехирургические состояния",
};
const DX_GOALS={cosmetic:"Эстетическое",functional:"Функциональное",reconstructive:"Реконструктивное",congenital:"Врождённое состояние"};
const codeFormat=/^[A-Z]\d{2}(?:\.[0-9A-Z]{1,8})?$/;
const serviceFormat=/^[AB]\d{2}(?:\.[0-9A-Z]{1,9}){2,6}(?:\/[0-9A-Z]+)?$/;
const codeLetters={"А":"A","В":"B","С":"C","Е":"E","Н":"H","К":"K","М":"M","О":"O","Р":"P","Т":"T","Х":"X","У":"Y"};
const regionCode=code=>oneLine(code).toUpperCase().replace(/[АВСЕНКМОРТХУ]/g,x=>codeLetters[x]);
/* Формулировки типовых случаев. Они предлагаются при выборе операции. */
const TYPICAL_DIAGNOSES = collections.TYPICAL_DIAGNOSES;
const sideLabel=side=>({r:"справа",l:"слева"})[side]||"";
function typicalDiagnosis(c,op){
  if(op.key==="custom"){
    return c.custom.dx?{operation:op.key,text:c.custom.dx,code:c.custom.dxCode}:null;
  }
  const opts=optOf(op.key);
  const editableDiagnosis = op.diagnosis || (op.diagOverride || op.base === null ? (op.diag || "").match(/^([A-Z]\d{2}(?:\.[A-Z0-9]+)?)\s+(.+)$/u)?.slice(1) || ["",op.diag || ""] : null);
  if(editableDiagnosis){
    const [code,text]=editableDiagnosis;
    return text.trim()?{operation:op.key,text,code:codeFormat.test(code)?code:"",
      site:op.key==="lipo"?c.lipoZones.map(z=>z.label).join(", "):"",side:""}:null;
  }
  let [code,text]=TYPICAL_DIAGNOSES[op.key]||TYPICAL_DIAGNOSES[op.base]||["",ucFirst(op.name)];
  let site="",side="";
  switch(op.base||op.key){
    case "blef_up":
      if(!/жиров/.test(op.diag||""))text="Избыток кожи верхних век. Эстетическая коррекция";
      break;
    case "lipofill_eye":{
      const area=({up:"верхних век",both:"верхних и нижних век"})[opts.lids];
      if(area)text="Дефицит объёма тканей "+area+". Эстетическая коррекция";
      break;
    }
    case "otoplasty":case "earlobe":side=sideLabel(opts.side);break;
    case "scar":site=opts.loc||"";break;
    case "lipo":site=c.lipoZones.map(z=>z.label).join(", ");break;
    case "gynecomastia":
      if(opts.nm==="mast"){code="";text="Показание к двусторонней подкожной мастэктомии";}
      break;
    case "co2":
      if(opts.zone==="vag"){code="";text="Изменения тканей влагалища и промежности. Уточнить гинекологическое показание";}
      else site=((OPS[op.key].opts.find(x=>x.id==="zone")?.choices||[]).find(([id])=>id===opts.zone)||[])[1]||"";
      break;
    case "hardware_rem":
      if(opts.device==="splint"){code="Z47.8";text="Последующий уход. Плановое снятие назубной шины";}
      if(opts.device==="internal"){code="Z47.0";text="Последующий уход. Плановое удаление внутренней фиксации";}
      site=({upper:"верхняя челюсть",lower:"нижняя челюсть",both:"обе челюсти"})[opts.jaws]||"";
      break;
    case "teeth":
      if(plurTeeth(opts.t||""))text="Ретинированные зубы";
      site=opts.t||"";
      break;
    case "abdomino":
      if(opts.diast){code="M62.0";text="Диастаз прямых мышц живота";}
      break;
    case "ext":{
      const template=EXT_TEMPLATES.find(t=>t.id===val("extTpl"));
      if(c.ext.diag){text=c.ext.diag;break;}
      if(template?.op===op.name){code="N81.6";text="Ректоцеле с пролапсом задней стенки влагалища";}
      else text=ucFirst(op.name)+". Уточнить показание";
      break;
    }
  }
  return {operation:op.key,text,code:ICD_REFERENCE[code]?code:"",site,side};
}
function automaticDiagnoses(c,ops,records){
  const manualMain=records.find(x=>x.role==="primary");
  const linked=new Set(records.filter(x=>["primary","indication"].includes(x.role)).map(x=>x.operation));
  const suggestions=ops.filter(op=>!linked.has(op.key)&&!(ops.length===1&&manualMain))
    .map(op=>typicalDiagnosis(c,op)).filter(Boolean);
  const primary=manualMain?null:suggestions.find(x=>x.operation==="custom")
    ||suggestions.find(x=>x.code&&x.code!=="Z41.1")||suggestions[0];
  return suggestions.map(x=>({...x,id:"auto:"+x.operation,automatic:true,
    role:x===primary?"primary":"indication",
    classification:x.code?{
      ...ICD_RU,
      version:ICD_REFERENCE[x.code]?ICD_REFERENCE_VERSION:ICD_RU.version,
      source:ICD_REFERENCE[x.code]?ICD_REFERENCE_SOURCE:"введено вручную"
    }:null}));
}

const dxRecords=new Map();
let diagnosisSequence=0, serviceSequence=0, dxEditing=null, serviceEditing=null;
const teamFor=c=>new Map([["one",c.doctors[0]],...(c.doc2?[["two",c.doc2]]:[]),...(c.ext?[["external",c.extDoc]]:[])]);
function dxDisplay(x){
  if(!x?.text)return BLANK;
  return [x.code&&x.classification?x.code:"",x.text,
    [x.site,x.side].filter(Boolean).join(", "),x.extension?"МКБ-С "+x.extension:"",x.linkEvidence].filter(Boolean).join(" · ");
}
function operationCodes(c,op){
  if(op.services)return op.services;
  if(op.key==="custom")return c.custom.service?[c.custom.service]:[];
  const options=optOf(op.key);
  switch(op.base||op.key){
    case "aug":{
      const index=options.acc==="submam"?(options.plane==="retro"?"001":"002"):(options.plane==="retro"?"005":"006");
      return ["A16.20.085."+index];
    }
    case "platysma":
      return options.type==="latmed"?["A16.30.058.009","A16.30.058.008"]:["A16.30.058.009"];
    case "co2":return options.zone==="vag"?[]:["A22.01.002"];
    case "smas":return options.tech==="plic"?["A16.30.058.013"]:[];
    case "gynecomastia":return options.nm==="mast"?[]:["A16.21.027"];
    case "mentoplasty":return options.dir==="smooth"?[]:["A16.07.027"];
    case "hardware_rem":return options.device==="splint"?["A15.03.011"]:[];
    case "lipo":{
      const face=c.lipoZones.filter(z=>z.face&&/брыли/i.test(z.label));
      const neck=c.lipoZones.filter(z=>z.face&&!face.includes(z));
      const body=c.lipoZones.filter(z=>!z.face);
      return [[body,"A16.01.034.001"],[neck,"A16.01.034.008"],[face,"A16.01.034.009"]]
        .filter(([zones])=>zones.length).map(([,code])=>code);
    }
    case "rhino_rib":return ["A16.08.066"];
    case "mastopexy_aug":return ["A16.20.085.012","A16.20.085.006"];
    case "reendo":return ["A16.30.026","A16.20.085.006"];
    case "ext":{
      const template=EXT_TEMPLATES.find(t=>t.id===val("extTpl"));
      if(template?.op===op.name)return ["A16.20.028.002","A16.20.030"];
      const code=regionCode(c.ext.code);
      return serviceFormat.test(code)?[code]:[];
    }
    default:return VERIFIED_SERVICES[op.base||op.key]?[VERIFIED_SERVICES[op.base||op.key]]:[];
  }
}
function syncCoding(c,ops){
  const keys=new Set(ops.map(op=>op.key));
  const entered=[...dxRecords.values()].filter(x=>!x.operation||keys.has(x.operation));
  const records=entered.concat(automaticDiagnoses(c,ops,entered));
  const main=records.find(x=>x.role==="primary");
  c.coding={records,main};
}
function selectOptions(select,entries,value){
  select.replaceChildren(...entries.map(([id,label])=>new Option(label,id)));
  if(entries.some(([id])=>id===value))select.value=value;
}
function showOperationDiagnoses(c,ops){
  const {main,records}=c.coding;
  $("opDiagnosisPreview").hidden=!ops.length;
  $("opDiagnosisText").textContent=main?(main.automatic?"Вариант по шаблону · ":"")+dxDisplay(main):"";
  $("opDiagnosisEdit").textContent=main?(main.automatic?"Сверить вариант":"Править"):"Указать диагноз";
  $("opAdditionalDiagnoses").innerHTML=records.filter(x=>x!==main).map(x=>{
    const label=x.automatic?"Вариант по шаблону · "+dxDisplay(x):x.role==="indication"?dxDisplay(x):DX_ROLES[x.role]+" · "+dxDisplay(x);
    return '<div class="coding-row"><span>'+esc(label)+'</span>'
      +'<button type="button" class="tbtn" data-diagnosis="'+escAttr(x.id)+'">Править</button></div>';
  }).join("");
}
function openDiagnosis(ops,draft){
  dxEditing=draft.automatic?{...draft,id:"",classification:null}:draft;
  $("dxAdvanced").open=draft.visitType==="complication";
  const roles=Object.entries(DX_ROLES).filter(([id])=>id!=="indication"||draft.role==="indication");
  selectOptions($("dxRole"),roles,draft.role);
  $("dxTitle").textContent=draft.visit?"Диагноз или причина текущего визита":
    draft.role==="primary"?"Основной диагноз":"Диагноз или состояние";
  selectOptions($("dxOperation"),[["","Не указано"],...ops.map(op=>[op.key,op.name])],draft.operation);
  selectOptions($("dxGoal"),[["","Не указана"],...Object.entries(DX_GOALS)],draft.goal);
  $("dxText").value=draft.text||"";
  $("dxCode").value=draft.code||"";
  $("dxVersion").value=draft.classification?.version===ICD_RU.version?"":draft.classification?.version||"";
  $("dxExtension").value=draft.extension||"";
  $("dxSite").value=draft.site||"";
  $("dxSide").value=draft.side||"";
  $("dxCause").value=draft.linkEvidence||"";
  $("dxRemove").hidden=!dxEditing.id;
  $("dxHint").textContent=draft.hint||(ICD_REFERENCE[draft.code]?ICD_REFERENCE[draft.code]:"");
  updateDiagnosisDialog();
  $("dxDialog").showModal();
}
function updateDiagnosisDialog(){
  const role=val("dxRole");
  $("dxCauseRow").hidden=role!=="complication"&&role!=="cause"&&dxEditing?.visitType!=="complication";
}
$("dxRole").addEventListener("change",updateDiagnosisDialog);
$("dxCode").addEventListener("input",()=>{
  const name=ICD_REFERENCE[regionCode(val("dxCode"))];
  $("dxHint").textContent=name?name+" · "+ICD_REFERENCE_VERSION:"";
});
$("dxForm").addEventListener("submit",e=>{
  e.preventDefault();
  const role=val("dxRole");
  const target=dxEditing.visit?visitRecords(dxEditing.visit):dxRecords;
  const text=oneLine(val("dxText")), code=regionCode(val("dxCode")), extension=regionCode(val("dxExtension"));
  const operation=val("dxOperation"), linkEvidence=role==="complication"||role==="cause"||dxEditing.visitType==="complication"?val("dxCause"):"";
  const warn=msg=>{$("dxHint").textContent=msg;};
  if(!text||code&&!codeFormat.test(code)||extension&&!codeFormat.test(extension)){warn("Проверьте формулировку и формат кода.");return;}
  if(extension&&!code){warn("Укажите базовый код МКБ-10 для стоматологического уточнения.");return;}
  if(role==="indication"&&!operation){warn("Выберите вмешательство для этой записи.");return;}
  if(role==="complication"&&code.startsWith("Z")){warn("Код статуса или обращения укажите отдельной записью.");return;}
  if(code==="Z54.0"&&!dxEditing.visit&&["primary","indication"].includes(role)){
    warn("Укажите состояние, по поводу которого выполняется вмешательство.");return;
  }
  const existing=[...target.values()].find(x=>
    (role==="primary"||(dxEditing.visit&&role==="reason"))&&x.role===role||
    role==="indication"&&x.role==="indication"&&x.operation===operation);
  if(dxEditing.id&&existing&&existing.id!==dxEditing.id)target.delete(existing.id);
  const id=dxEditing.id||existing?.id||"dx:"+ ++diagnosisSequence;
  target.set(id,{id,role,text,code,extension,operation,site:val("dxSite"),side:val("dxSide"),goal:val("dxGoal"),
    linkEvidence,classification:code?{...ICD_RU,version:val("dxVersion")||(ICD_REFERENCE[code]?ICD_REFERENCE_VERSION:ICD_RU.version),
      source:ICD_REFERENCE[code]?ICD_REFERENCE_SOURCE:"введено вручную",
      reference:ICD_REFERENCE[code]?ICD_REFERENCE_SOURCE:""}:null});
  $("dxDialog").close();
  if(dxEditing.visit)renderExams();
  generate();
});
$("dxRemove").addEventListener("click",()=>{
  const target=dxEditing.visit?visitRecords(dxEditing.visit):dxRecords;
  target.delete(dxEditing.id);
  $("dxDialog").close();
  if(dxEditing.visit)renderExams();
  generate();
});
function openService(c,ops,row){
  serviceEditing=row;
  selectOptions($("serviceDoctor"),[...teamFor(c)].map(([id,doctor])=>[id,doctor.name]),row.owner||"one");
  selectOptions($("serviceOperation"),[["","Не указано"],...ops.map(op=>[op.key,op.name])],row.operation);
  $("serviceName").value=row.title||"";
  $("serviceVersion").value=row.classification?.version===SERVICE_RU.version?"":row.classification?.version||"";
  $("serviceCode").value=row.code||"";
  $("serviceUnits").value=row.units||"";
  $("serviceStage").value=row.stage||"";
  $("serviceSite").value=row.site||"";
  $("serviceSide").value=row.side||"";
  $("serviceStatus").value=row.status||"done";
  $("serviceHint").textContent=SERVICE_NAMES[row.code]?SERVICE_NAMES[row.code]+" · "+SERVICE_EDITION:"";
  $("serviceRemove").hidden=!row.id;
  $("serviceTitle").textContent="Услуга текущего визита";
  $("serviceDialog").showModal();
}
$("serviceCode").addEventListener("input",()=>{
  const name=SERVICE_NAMES[regionCode(val("serviceCode"))];
  $("serviceHint").textContent=name?name+" · "+SERVICE_EDITION:"";
});
$("serviceForm").addEventListener("submit",e=>{
  e.preventDefault();
  const title=oneLine(val("serviceName")), code=regionCode(val("serviceCode")), status=val("serviceStatus");
  const target=visitServices(serviceEditing.visit);
  const warn=msg=>{$("serviceHint").textContent=msg;};
  if(!title||code&&!serviceFormat.test(code)){warn("Проверьте название и формат кода услуги.");return;}
  const id=serviceEditing.id||"extra:"+ ++serviceSequence;
  const classification=code
    ?{
      ...SERVICE_RU,
      version:val("serviceVersion")||(SERVICE_NAMES[code]?SERVICE_EDITION:SERVICE_RU.version),
      source:SERVICE_NAMES[code]?SERVICE_SOURCE:"введено вручную"
    }
    :null;
  const {visit,...row}=serviceEditing;
  target.set(id,{...row,id,title,code,classification,status,owner:val("serviceDoctor"),
    operation:val("serviceOperation"),units:val("serviceUnits"),stage:val("serviceStage"),site:val("serviceSite"),side:val("serviceSide")});
  $("serviceDialog").close();
  if(visit)renderExams();
  generate();
});
$("serviceRemove").addEventListener("click",()=>{
  const target=visitServices(serviceEditing.visit);
  target.delete(serviceEditing.id);
  $("serviceDialog").close();
  if(serviceEditing.visit)renderExams();
  generate();
});
document.querySelectorAll("[data-close-dialog]").forEach(b=>b.addEventListener("click",()=>b.closest("dialog").close()));
function editEpisodeDiagnosis(){
  const {c,ops}=prepare();
  const primary=c.coding.main;
  if(primary?.id==="auto:custom"||!primary&&c.manualOnly)jumpToField("customDx");
  else openDiagnosis(ops,primary||{role:"primary"});
}
$("opDiagnosisEdit").addEventListener("click",editEpisodeDiagnosis);
$("opDiagnosisAdd").addEventListener("click",()=>{
  const {ops}=prepare();
  openDiagnosis(ops,{role:"concom"});
});
$("opAdditionalDiagnoses").addEventListener("click",e=>{
  const button=e.target.closest("button[data-diagnosis]");
  if(!button)return;
  const {c,ops}=prepare();
  const row=c.coding.records.find(x=>x.id===button.dataset.diagnosis);
  if(row?.id==="auto:custom")jumpToField("customDx");
  else if(row)openDiagnosis(ops,row);
});
selectOptions($("serviceCodes"),Object.entries(SERVICE_NAMES));
selectOptions($("dxCodes"),Object.entries(ICD_REFERENCE));

/* ================= тексты по операциям: автотекст + ручная правка ================= */
/* пока поле не трогали – обновляется само; после правки – остаётся как написал врач (↺ возвращает автотекст) */
const AUTO_IDS=["local1","local2","proto","exLife"];
const autoTextChanged=id=>!!$(id).dataset.dirty&&$(id).dataset.base!==$(id).dataset.auto;
const linesOf=t=>String(t||"").split("\n").map(x=>x.trim()).filter(Boolean);
function autoTexts(c,ops){
  const st=ops.filter(o=>!o.ext), mine=o=>!!c.doc2&&c.ops2.has(o.key);
  const one=st.filter(o=>!mine(o)), two=st.filter(mine);
  const rm=recModel(c,ops);
  return {one,two,localSt:st.length?localText(st):"",
    local1:one.length?localText(one):"", local2:two.length?localText(two):"",
    proto:st.length?protocolParas(c,st).join("\n"):"", exLife:lifeCompact(c),
    rec1:rm.ex1,
    rec2Regimen:rm.beh,
    rec2Treatment:rm.med};
}
function syncAuto(c,ops){
  const a=autoTexts(c,ops), t={};
  AUTO_IDS.forEach(id=>{
    const el=$(id), box=el.closest(".autofld"), dirty=!!el.dataset.dirty;
    el.dataset.auto=a[id];
    if(!dirty&&el.value!==a[id])el.value=a[id];
    box.classList.toggle("dirty",dirty);
    box.querySelector(".af-tag").hidden=!dirty;
    box.querySelector(".af-reset").hidden=!dirty;
    const warning=box.querySelector(".af-warn");
    if(!warning.querySelector("button")){
      const keep=document.createElement("button");
      keep.type="button";
      keep.className="af-reset";
      keep.textContent="Оставить правку";
      keep.addEventListener("click",()=>{el.dataset.base=el.dataset.auto;generate();});
      warning.append(" ",keep);
    }
    warning.hidden=!autoTextChanged(id);
    t[id]=oneLineKeep(id,c.manualOnly&&id!=="exLife"?a[id]:el.value);
  });
  c.txt=t;
  const x=c.ext, two=!!c.doc2&&a.two.length;
  const joinParts=arr=>arr.filter(Boolean).map((v,i)=>i?ucFirst(v):v).join(" ")||BLANK;
  const ed=id=>!!$(id).dataset.dirty;
  const lSt=two&&!ed("local1")&&!ed("local2")?[a.localSt]:[a.one.length?t.local1:"",two?t.local2:""];
  c.localAll=joinParts(lSt.concat(x?[x.local]:[]));
  c.protoLines=linesOf(t.proto).concat(x?linesOf(x.proto).map((l,i)=>i?l:ucFirst(l)):[]);
  if(!c.protoLines.length)c.protoLines=[BLANK];
  c.rec1Lines=a.rec1; c.rec2Regimen=a.rec2Regimen; c.rec2Treatment=a.rec2Treatment;
  const extOp=ops.find(o=>o.ext);
  c.parts=[{key:"one",who:c.doctors[0],ops:a.one,local:t.local1||BLANK,date:c.dConsult}]
    .concat(c.doc2?[{key:"two",who:c.doctors[1],ops:a.two,local:t.local2||BLANK,date:c.dConsult2}]:[])
    .concat(x?[{key:"external",who:c.extDoc,ops:[extOp],local:x.local||BLANK,date:c.dConsult,ext:true}]:[])
    .filter(p=>p.ops.length);
}
/* диагноз и локальный статус – одной строкой, протокол и рекомендации – построчно */
const oneLineKeep=(id,v)=>/^(diag|local|exLife)/.test(id)?oneLine(v):String(v).trim();
function prepare(){
  const c=collect(), ops=opList(c);
  syncCoding(c,ops);
  adjustTimes(c,ops);
  syncAuto(c,ops);
  return {c,ops};
}
AUTO_IDS.forEach(id=>{
  const el=$(id);
  el.addEventListener("input",()=>{
    if(!el.dataset.dirty){el.dataset.dirty="1";el.dataset.base=el.dataset.auto||"";}
    schedule();
  });
});
document.querySelectorAll(".af-reset").forEach(b=>b.addEventListener("click",()=>{
  const el=$(b.dataset.for); delete el.dataset.dirty; delete el.dataset.base; schedule();
}));
function clearAutoEdits(){AUTO_IDS.forEach(id=>{delete $(id).dataset.dirty;delete $(id).dataset.base;});}

/* ---------- хирург не из штата ---------- */
let extOn=false;
function renderExt(){$("extBox").hidden=!extOn;$("extAdd").hidden=extOn;}
$("extAdd").addEventListener("click",()=>{extOn=true;renderExt();schedule();$("extName").focus();});
$("extDel").addEventListener("click",()=>{extOn=false;renderExt();schedule();});
$("extTpl").innerHTML='<option value="">– свой текст –</option>'+EXT_TEMPLATES.map(t=>'<option value="'+t.id+'">'+esc(t.label)+'</option>').join("");
$("extTpl").addEventListener("change",()=>{
  const t=EXT_TEMPLATES.find(x=>x.id===$("extTpl").value); if(!t)return;
  const F={extPos:t.pos,extOp:t.op,extDiag:"",extComplaint:t.complaint,extLocal:t.local,extProto:t.proto,extRec:t.rec,extDur:String(t.dur||60),extCode:t.code||""};
  Object.entries(F).forEach(([id,v])=>{$(id).value=v;});
  schedule();toast("Шаблон подставлен – проверьте текст");
});

function renderCustomOperation(){
  $("customAdd").hidden=customOn;
  $("customBox").hidden=!customOn;
  renderOps2();
}
$("customAdd").addEventListener("click",()=>{
  customOn=true;
  renderCustomOperation();
  schedule();
  $("customName").focus();
});
$("customRemove").addEventListener("click",()=>{
  customOn=false;
  renderCustomOperation();
  schedule();
  $("customAdd").focus();
});
$("customName").addEventListener("input",renderOps2);

/* ================= интерфейс ================= */
let toastTimer=null;
function toast(msg,kind){
  const t=$("toast");t.textContent=msg;t.className="show "+(kind||"ok");
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.className="";},2800);
}
function setStatus(msg){$("status").textContent=msg||"";}
const plural=(n,a,b,c)=>{const x=n%10,y=n%100;return x===1&&y!==11?a:(x>=2&&x<=4&&(y<12||y>14)?b:c);};
const durText=m=>((m>=60?Math.floor(m/60)+" ч ":"")+(m%60?m%60+" мин":"")).trim();
function setMeta(id,text,on){const el=$(id);el.textContent=text;el.classList.toggle("on",!!on);}
const docCount=c=>(c.consult?c.parts.length:0)+3+(c.overnight?1+c.nights:1)+3;
/* Время события хранится в минутах от полуночи дня операции. */
const MINUTES_PER_DAY=24*60;
const dayOffset=minutes=>Math.floor(minutes/MINUTES_PER_DAY);
const eventDate=(date,minutes)=>addDays(date,dayOffset(minutes));
const round5=m=>Math.ceil(m/5)*5;
function adjustTimes(c,ops){
  const {e:end}=opTimes(c,ops), exams=[], notes=[];
  const later=(label,requested,minimum)=>{
    const minute=Math.max(requested,round5(minimum));
    if(minute!==requested)notes.push(label+" · "+fmtShort(eventDate(c.dop,minute))+" "+minToHM(minute));
    return minute;
  };
  const first=later("Осмотр после операции",hmToMin(c.overnight?c.tEve:c.tDay),end+(c.overnight?60:30));
  exams.push({key:c.overnight?"ward:evening":"ward:day",kind:c.overnight?"eve":"day",minute:first,
    title:c.overnight?"Осмотр после операции · "+fmtShort(eventDate(c.dop,first)):"Осмотр лечащим врачом"});
  for(let i=1;i<=c.nights;i++){
    const minute=later("Осмотр",i*MINUTES_PER_DAY+hmToMin(c.tMor),exams.at(-1).minute+30);
    exams.push({key:"ward:morning:"+i,kind:i===c.nights?"final":"mid",minute,
      title:"Осмотр лечащим врачом · "+fmtShort(eventDate(c.dop,minute))+(i===c.nights?" · выписка":"")});
  }
  const discharge=later("Выписка",c.nights*MINUTES_PER_DAY+hmToMin(c.tDisch),exams.at(-1).minute+60);
  c.tDisch=minToHM(discharge);
  c.timeline={exams,discharge};
  c.timeNotes=notes;
}
/* ---------- что не заполнено (баннер над листами и вопрос перед выгрузкой) ---------- */
function missingItems(c,ops){
  const m=[], push0=m.push.bind(m);
  m.push=(t,f,kind="missing")=>push0({t,f,kind});
  const main=c.coding.main;
  if(!main)m.push("основной диагноз",c.manualOnly?"customDx":"opDiagnosisEdit");
  if(c.custom){
    if(!c.custom.protocol)m.push("описание операции","customProtocol");
    if(val("customDxCode")&&!c.custom.dxCode)m.push("формат кода МКБ-10","customDxCode","check");
    if(val("customService")&&!c.custom.service)m.push("формат кода услуги","customService","check");
  }
  if(!c.fio)m.push("ФИО пациента","fio");
  if(!c.card)m.push("номер карты","card");
  if(!c.dob)m.push("дата рождения","dob");
  if(!c.height||!c.weight)m.push("рост/вес",c.height?"weight":"height");
  if(!c.blood)m.push("группа крови","blood");
  if(!c.labs)m.push("результаты обследования","labs");
  if(!c.anamnesis&&c.allergy===BLANK)m.push("аллергоанамнез","allergy");
  if(!c.anamnesis&&c.therapy===BLANK)m.push("постоянная терапия","therapy");
  if(!c.manualOnly){
    if(!c.opComplications)m.push("интраоперационные осложнения","opComplications");
    if(c.bloodLoss===BLANK)m.push("кровопотеря","bloodLoss");
  }
  if(!val("tOpEnd"))m.push("фактическое окончание операции","tOpEnd");
  if(opTimes(c,ops).dur===0)m.push("начало и окончание операции совпадают","tOpEnd","check");
  for(const [label,fields] of [
    ["при поступлении",VITAL_FIELDS.adm],
    ["после операции",VITAL_FIELDS.post],
    ["при выписке",VITAL_FIELDS.disch]
  ]){
    const field=Object.values(fields).find(id=>!val(id));
    if(field)m.push("показатели "+label,field);
  }
  if(!c.overnight&&dayOffset(c.timeline.discharge)>0)m.push("выписка перенесена на следующие сутки","overnight","check");
  const recommendations=recModel(c,ops);
  AUTO_IDS.filter(id=>!c.manualOnly&&id!=="exLife"&&(c.doc2||!id.endsWith("2"))&&autoTextChanged(id))
    .forEach(id=>m.push("ручная правка: "+$("l_"+id).textContent,id,"conflict"));
  if(recommendations.conflicts.length)m.push("различающиеся назначения","recMed","check");
  if(c.consult){
    if(!c.dConsult)m.push("дата консультации","dConsult");
    if(c.dConsult&&c.dConsult>c.dop)m.push("консультация позже операции","dConsult","check");
    if(c.dConsult2&&c.dConsult2>c.dop)m.push("консультация второго врача позже операции","dConsult2","check");
  }
  if(c.doctor===BLANK)m.push("оперирующий врач","doctorSel");
  if(c.anest&&c.anest!=="local"){if(c.anesth===BLANK)m.push("анестезиолог","anesthSel");if(c.anesNurse===BLANK)m.push("сестра-анестезист","anesNurseSel");}
  if(anyOp(ops,o=>o.implant)&&(!c.impl.vol||!c.impl.snR||!c.impl.snL))m.push("эндопротезы (объём, SN)",!c.impl.vol?"implVol":(!c.impl.snR?"implSnR":"implSnL"));
  if(lipoCard().checked&&!c.lipoZones.length)m.push("зоны липосакции","lipoZones");
  if(c.sel.includes("hardware_rem")){
    const device=$("opt_hardware_rem_device"), jaw=$("opt_hardware_rem_jaws");
    if(!optOf("hardware_rem").device)m.push("вид снимаемой конструкции",device?.id||"opFilter");
    if(!optOf("hardware_rem").jaws)m.push("область удаления конструкции",jaw?.id||"opFilter");
  }
  if(c.lipoZones.length&&(!c.lipoInf||!c.lipoAsp))m.push("объёмы липосакции",c.lipoInf?"lipoAsp":"lipoInf");
  if(c.doc2&&!c.ops2.size)m.push("операции второго врача","ops2List");
  if(c.ext){
    if(c.ext.name===BLANK)m.push("ФИО хирурга не из штата","extName");
    if(!c.ext.op)m.push("его операция","extOp");
    if(!c.ext.proto.trim())m.push("его протокол","extProto");
  }
  if(hmToMin(c.tPreop)<hmToMin(c.tPrimary))m.push("время: предоперационный эпикриз раньше первичного осмотра","tPreop","check");
  if(hmToMin(c.tPreop)>=hmToMin(c.opStart))m.push("время: предоперационный эпикриз позже начала операции","tPreop","check");
  return m;
}
function exportBlocker(){
  if(!rendered||!docSheets.length)return {
    text:"Комплект ещё не собран. Выберите хотя бы одну операцию.",
    action:"К выбору операции", follow:()=>jumpToField("opFilter")
  };
  if(blockConflicts.length)return {
    text:"Комплект нельзя выгрузить, пока не разрешены конфликты ручных правок.",
    action:"К конфликту", follow:()=>jumpToConflict(blockConflicts[0])
  };
  if(!$("docs").querySelector("[data-modified]"))return {
    text:"Черновик пуст. Заполните хотя бы один абзац или перенесите в него сверенный вариант.",
    action:"К первому документу", follow:()=>jumpToDoc(docSheets[0])
  };
  return null;
}
function allowExport(){
  flushPreview();
  if(mode==="exam"){
    if(!rendered||!$("docs").querySelector("[data-modified]")){toast("Перенесите или заполните хотя бы один абзац черновика","warn");return false;}
    if(blockConflicts.length){
      toast("Сначала разрешите конфликты ручных правок","warn");
      $("editBanner").scrollIntoView({block:"nearest"});
      return false;
    }
    return true;
  }
  const problem=exportBlocker();
  if(!problem)return true;
  showExportProblem(problem);
  openReview();
  return false;
}
function updateHints(c,ops,miss){
  renderSelChips();renderScen();
  for(const button of document.querySelectorAll("#opFindings button[data-field], #anamFields button[data-field]")){
    const selected=!isTemplateFinding(button.dataset.field)&&val(button.dataset.field)===button.value;
    button.setAttribute("aria-pressed",String(selected));
    button.classList.toggle("on",selected);
  }
  $("standardOpTexts").hidden=customOn&&!c.sel.length&&!c.ext;
  $("timeAdj").textContent=ops.length&&c.timeNotes.length?"Перенос по хронологии: "+c.timeNotes.join(" · "):"";
  $("checkBox").hidden=!miss.length;
  $("checkText").innerHTML=miss.map(x=>'<button type="button" data-f="'+x.f+'">'+esc(x.t)+'</button>').join("");
  $("anamFields").classList.toggle("dim",!!c.anamnesis);
  $("hAnamPaste").textContent=c.anamnesis?"вставлен – заменяет поля ниже":"";
  $("hLabsPaste").textContent=c.labs?"вставлены":"";
  const age=c.dob?ageAt(c.dob,c.dop):null;
  $("hAge").textContent=age!==null&&age>=0&&age<130?age+" "+yearsWord(age):"";
  $("hSex").textContent=c.fio&&$("sex").value==="auto"?(c.sex==="m"?"муж.":"жен.")+" – по ФИО":"";
  const hh=parseFloat(c.height)/100,w=parseFloat(c.weight);
  $("hBmi").textContent=hh>0&&w>0?"ИМТ "+(w/hh/hh).toFixed(1).replace(".",","):"";
  $("hAnest").textContent=$("anest").value==="auto"&&c.sel.length?"→ "+(c.anest==="eth"?"КЭТН":"ЛМА"):"";
  const n=ops.length, ot=opTimes(c,ops), dc=docCount(c);
  const unknownEnd=c.manualOnly&&!c.opEnd;
  $("hOpEnd").textContent=c.opEnd||!n||unknownEnd?"":"авто "+minToHM(ot.e);
  $("opSummary").innerHTML=n
    ?'<b>'+n+' '+plural(n,"позиция","позиции","позиций")+'</b>'+(unknownEnd?"":' · ≈ '+durText(ot.dur))+' · '+(c.overnight?c.nights+' '+plural(c.nights,"ночь","ночи","ночей"):'одним днём')+' · '+dc+' док.'
    :'Выберите хотя бы одну операцию';
  setMeta("mPatient",c.fio?(c.fio.split(/\s+/)[0]+(age!==null&&age>=0?", "+age:"")):"не заполнено",!!c.fio);
  setMeta("mOps",n?n+" · "+(c.overnight?"ночь":"1 день"):"не выбрано",n>0);
  const anamCustom=!!c.anamnesis||[c.chronic,c.past,c.habits,c.heredity,c.concom,c.compl].some(t=>t!==BLANK)
    ||["allergy","therapy"].some(id=>val(id)&&!isTemplateFinding(id));
  const anamSuggested=["allergy","therapy"].some(id=>isTemplateFinding(id));
  setMeta("mAnam",anamCustom?"заполнено":anamSuggested?"по шаблону":"к заполнению",anamCustom);
  setMeta("mTime",minToHM(ot.s)+(unknownEnd?"":"–"+minToHM(ot.e))+(c.consult?" · +приём":""),false);
  const recTouched=recState.off.size||recState.on.size||recState.custom.length||recState.edits.size;
  const rm=recModel(c,ops);
  setMeta("mRec",rm.count+" "+plural(rm.count,"пункт","пункта","пунктов")+(recTouched?" · изменено":"")+(c.rehab?" · реабилитация":""),!!recTouched||c.rehab);
  renderRecs(c,ops);
  setMeta("mExam",c.labs?"анализы вставлены":"анализы не вставлены",!!c.labs);
  $("caseDate").textContent=fmtShort(c.dop)+" · "+(c.overnight?"стационар":"одним днём");
  $("caseDoctor").textContent=c.doctor===BLANK?"Выбрать врача":c.doctors.map(d=>d.name).join(" + ");
  setMeta("mTeam",c.doctors.map(d=>d.name.split(" ")[0]).join(" + "),c.doctors.length>1);
  $("l_local1").textContent=c.doc2?"Локальный статус – операции врача 1":"Локальный статус";
  if(mode==="exam")setMeta("mExams",exams.length+" "+plural(exams.length,"осмотр","осмотра","осмотров"),exams.length>0);
  else showOperationDiagnoses(c,ops);
}
function shortName(title){
  if(title.startsWith("Осмотр после операции"))return "Осмотр · после операции";
  const date=title.match(/\b\d{2}\.\d{2}(?=\.\d{2}\b)/)?.[0];
  if(title.startsWith("Осмотр")&&date)return "Осмотр · "+date+(title.includes("неявка")?" · неявка":"");
  if(title.startsWith("Первичный приём")){
    const doctor=title.split(" – ")[1]?.split(" ")[0];
    return doctor?"Приём · "+doctor:"Приём";
  }
  if(title.startsWith("Предоперационный"))return "Предоперационный";
  if(title.startsWith("Протокол"))return "Протокол";
  if(title.includes("экземпляр 1"))return "Выписка · история";
  if(title.includes("экземпляр 2"))return "Выписка · пациенту";
  if(title.startsWith("Осмотр"))return "Осмотр";
  return title;
}
const docEdits=new Map();
let blockConflicts=[], rendered=null, timer=null;
const compactReader=matchMedia("(max-width: 900px)");
const preview=$("main"), docToolbar=$("toolbar"), docNav=$("docnav");
const dataScroller=document.querySelector(".p-scroll");
let docSheets=[], navFrame=null;
const readingLine=()=>docToolbar.getBoundingClientRect().bottom+12;
const pageScrollsDocuments=()=>compactReader.matches&&mode==="exam";
function currentSheet(){
  if(!docSheets.length||!preview.getClientRects().length)return null;
  const line=readingLine();
  const scrollBox=pageScrollsDocuments()?document.documentElement:preview;
  if(scrollBox.scrollTop>0&&scrollBox.scrollTop+scrollBox.clientHeight>=scrollBox.scrollHeight-2)
    return docSheets.at(-1);
  let current=docSheets[0];
  for(const sheet of docSheets){
    if(sheet.getBoundingClientRect().top>line+1)break;
    current=sheet;
  }
  return current;
}
function syncDocNav(){
  const key=currentSheet()?.dataset.key;
  for(const button of docNav.children){
    const active=button.dataset.doc===key;
    button.classList.toggle("active",active);
    if(!active){button.removeAttribute("aria-current");continue;}
    button.setAttribute("aria-current","location");
    const chip=button.getBoundingClientRect(), strip=docNav.getBoundingClientRect();
    if(chip.left<strip.left)docNav.scrollLeft+=chip.left-strip.left;
    else if(chip.right>strip.right)docNav.scrollLeft+=chip.right-strip.right;
  }
}
function scheduleDocNav(){
  if(navFrame!==null)return;
  navFrame=requestAnimationFrame(()=>{navFrame=null;syncDocNav();});
}
function jumpToDoc(sheet,offset=0){
  const page=pageScrollsDocuments();
  const scroller=page?window:preview;
  const currentTop=page?window.scrollY:preview.scrollTop;
  const top=currentTop+sheet.getBoundingClientRect().top-readingLine()-offset;
  scroller.scrollTo({top,behavior:"instant"});
}
function buildNav(anchor){
  docSheets=[...$("docs").querySelectorAll(".sheet")];
  docNav.replaceChildren(...docSheets.map(sheet=>{
    const button=document.createElement("button");
    button.type="button";
    button.className="navchip";
    button.dataset.doc=sheet.dataset.key;
    button.textContent=shortName(sheet.dataset.title);
    button.title=sheet.dataset.title;
    button.addEventListener("click",()=>{jumpToDoc(sheet);syncDocNav();});
    return button;
  }));
  if(anchor&&preview.getClientRects().length){
    const sheet=docSheets.find(doc=>doc.dataset.key===anchor.key);
    if(sheet)jumpToDoc(sheet,anchor.offset);
    else (pageScrollsDocuments()?window:preview).scrollTo({top:0,behavior:"instant"});
  }
  syncDocNav();
}
preview.addEventListener("scroll",scheduleDocNav,{passive:true});
window.addEventListener("scroll",scheduleDocNav,{passive:true});
window.addEventListener("resize",scheduleDocNav);
// Use the generated document keys so tips only reference documents in this case.
const usesByField={
  height:["admission","preop","caprini"], weight:["admission","preop","caprini"],
  blood:["operation"], labs:["preop","discharge"],
  allergy:["consult","admission","preop","discharge"], therapy:["consult","admission","preop","discharge"],
  opDiagnosisEdit:["consult","admission","preop","operation","ward","discharge"],
  customDx:["consult","admission","preop","operation","ward","discharge"], customDxCode:["consult","admission","preop","operation","ward","discharge"],
  local1:["consult:one","admission","preop","discharge"], local2:["consult:two","admission","preop","discharge"],
  tOpEnd:["operation","ward","discharge"], tPreop:["preop"],
  overnight:["ward","discharge"], recMed:["discharge"], dConsult:["consult"], dConsult2:["consult:two"],
  doctorSel:["*"], anesthSel:["operation"], anesNurseSel:["operation"],
  extName:["consult:external","operation","discharge"], extOp:["consult:external","admission","preop","operation","discharge"],
  ops2List:["consult","admission","preop","operation","discharge"], lipoZones:["*"],
};
function issueDocuments(field){
  const sections=usesByField[field]||
    (["fio","card","dob"].includes(field) ? ["*"] :
      Object.values(VITAL_FIELDS.adm).includes(field) ? ["admission","preop","discharge"] :
      Object.values(VITAL_FIELDS.post).includes(field) ? ["ward:day","ward:evening"] :
      Object.values(VITAL_FIELDS.disch).includes(field) ? ["ward:morning","discharge"] : ["operation"]);
  return docSheets.filter(sheet=>sections.some(section=>
    section==="*"||sheet.dataset.key===section||sheet.dataset.key.startsWith(section+":")));
}
function reviewButton(copy,action){
  const button=document.createElement("button");
  button.type="button";
  button.className="review-link";
  button.textContent=copy;
  button.addEventListener("click",action);
  return button;
}
function reviewRow(button,context){
  const item=document.createElement("li");
  item.append(button);
  if(context){
    const small=document.createElement("span");
    small.className="review-location";
    small.textContent=context;
    item.append(small);
  }
  return item;
}
function openReview(){
  flushPreview();
  setMobileView("docs");
  const summary=$("reviewSummary");
  jumpToDoc(summary);
  summary.focus({preventScroll:true});
}
function showExportProblem(problem){
  const box=$("exportProblem");
  box.hidden=!problem;
  box.replaceChildren();
  if(problem)box.append(problem.text,reviewButton(problem.action,problem.follow));
}
function jumpToConflict(conflict){
  if(conflict.el){
    jumpToDoc(conflict.el.closest(".comparison"));
    conflict.el.closest(".comparison").querySelector(".comparison-conflict button")?.focus({preventScroll:true});
  }else{
    const row=$("editConflicts").children[blockConflicts.indexOf(conflict)];
    if(row){
      jumpToDoc(row);
      row.querySelector("button")?.focus({preventScroll:true});
    }
  }
}
function renderHistoryReview(){
  if(mode!=="hist")return;
  const groups=$("reviewGroups");
  const open=new Map([...groups.children].map(element=>[element.dataset.kind,element.open]));
  const issues=new Map();
  for(const entry of rendered.issues){
    const key=entry.kind+":"+entry.f;
    if(issues.has(key))issues.get(key).titles.add(entry.t);
    else issues.set(key,{...entry,titles:new Set([entry.t]),sheets:issueDocuments(entry.f)});
  }
  $("reviewDocumentList").replaceChildren(...docSheets.map(sheet=>{
    const checks=[...issues.values()].filter(issue=>issue.sheets.includes(sheet)).length;
    const conflicts=blockConflicts.filter(conflict=>conflict.doc==="hist/"+sheet.dataset.key).length;
    const context=[
      checks?checks+" "+plural(checks,"пункт для проверки","пункта для проверки","пунктов для проверки"):"",
      conflicts?"есть конфликт черновика":""
    ].filter(Boolean).join(" · ");
    return reviewRow(reviewButton(sheet.dataset.title,()=>jumpToDoc(sheet)),context);
  }));
  $("reviewDocuments").hidden=!docSheets.length;
  const sections=[];
  for(const [kind,title] of [["missing","Не заполнено"],["check","Проверьте"],["conflict","Конфликт ручных правок"]]){
    const rows=[...issues.values()].filter(issue=>issue.kind===kind).map(issue=>
      reviewRow(reviewButton([...issue.titles].join(" · "),()=>jumpToField(issue.f)),
        [...new Set(issue.sheets.map(sheet=>sheet.dataset.title))].join(" · ")));
    if(kind==="conflict"){
      for(const conflict of blockConflicts){
        rows.push(reviewRow(reviewButton(conflict.label,()=>jumpToConflict(conflict)),conflict.title));
      }
    }
    if(!rows.length)continue;
    const details=document.createElement("details");
    const summary=document.createElement("summary");
    const list=document.createElement("ul");
    summary.textContent=title+" · "+rows.length;
    details.dataset.kind=kind;
    details.open=open.get(kind)??true;
    list.append(...rows);
    details.append(summary,list);
    sections.push(details);
  }
  groups.replaceChildren(...sections);
  if(!$("exportProblem").hidden)showExportProblem(exportBlocker());
}
$("openReview").addEventListener("click",openReview);
$("reviewCase").addEventListener("click",()=>{
  flushPreview();
  if(mobilePositions.docs) setMobileView("docs");
  else openReview();
});
function renderBlockConflicts(){
  $("editBanner").hidden=!blockConflicts.length;
  $("editText").textContent="Проверьте ручные правки: исходные данные изменились.";
  $("editConflicts").replaceChildren(...blockConflicts.map((conflict,i)=>{
    const row=document.createElement("div");
    row.className="edit-conflict";
    const name=document.createElement("span");
    name.textContent=conflict.title+" · "+conflict.label;
    if(!conflict.el&&mode==="hist")name.textContent+=" · исходный абзац отсутствует";
    row.append(name);
    if(conflict.el){
      const keep=document.createElement("button");
      keep.type="button"; keep.className="tbtn"; keep.dataset.keep=String(i);
      keep.textContent="Оставить правку";
      row.append(keep);
      if(mode==="hist"){
        const use=document.createElement("button");
        use.type="button"; use.className="tbtn"; use.dataset.use=String(i);
        use.textContent="Взять новый вариант";
        row.append(use);
      }
    }else if(mode==="hist"){
      const previous=document.createElement("details");
      const summary=document.createElement("summary");
      const text=document.createElement("pre");
      summary.textContent="Посмотреть мою правку";
      text.textContent=safeDocument(conflict.edit.html).textContent;
      previous.append(summary,text);
      row.append(previous);
    }
    const reset=document.createElement("button");
    reset.type="button"; reset.className="tbtn"; reset.dataset.reset=String(i);
    reset.textContent=conflict.el?"Очистить абзац":"Удалить правку";
    row.append(reset);
    return row;
  }));
  document.body.classList.toggle("export-conflict",!!blockConflicts.length);
  renderHistoryReview();
}
$("editConflicts").addEventListener("click",e=>{
  const btn=e.target.closest("button");
  if(!btn)return;
  const conflict=blockConflicts[Number(btn.dataset.keep??btn.dataset.reset??btn.dataset.use)];
  if(!conflict)return;
  if(btn.dataset.use!==undefined){
    conflict.el.closest(".comparison").querySelector(".accept-block").click();
    return;
  }
  const edits=docEdits.get(conflict.doc);
  if(btn.dataset.keep!==undefined){
    conflict.edit.base=conflict.el.dataset.base;
    conflict.edit.caseKey=rendered.caseKey;
  }
  else edits.delete(conflict.id);
  if(!edits.size)docEdits.delete(conflict.doc);
  generate();
});
function showParts(parts,anchor){
  const docs=$("docs"), present=new Set();
  const openCandidates=new Map();
  if(mode==="hist"){
    for(const sheet of docs.querySelectorAll(".sheet")){
      const open=[...sheet.querySelectorAll(".candidate[open]")].map(panel=>panel.nextElementSibling.dataset.block);
      openCandidates.set(sheet.dataset.key,new Set(open));
    }
  }
  docs.replaceChildren(safeDocument(parts.join("")));
  blockConflicts=[];
  docs.querySelectorAll(".sheet").forEach(sheet=>{
    const title=sheet.querySelector(".doctag");
    applyBlockRules(sheet, rendered.ops);
    sheet.dataset.title=title.textContent;
    const reveal=document.createElement("button");
    reveal.type="button";
    reveal.className="qchip reveal-template";
    reveal.textContent="Показать варианты";
    reveal.addEventListener("click",()=>{
      const panels=[...sheet.querySelectorAll(".candidate")];
      const show=panels.some(panel=>!panel.open);
      panels.forEach(panel=>panel.open=show);
      reveal.textContent=show?"Свернуть варианты":"Показать варианты";
    });
    title.append(" ",reveal);
    const legend=document.createElement("div");
    legend.className="comparison-legend";
    for(const label of ["Варианты шаблона","Ваш черновик"]){
      const column=document.createElement("span");
      column.textContent=label;
      legend.append(column);
    }
    title.after(legend);
    const doc=mode+"/"+sheet.dataset.key;
    present.add(doc);
    const edits=docEdits.get(doc);
    const seen=new Map();
    [...sheet.querySelector(".docbody").children].forEach(el=>{
      if(!el.textContent.trim())return;
      const heading=el.querySelector("b")?.textContent?.trim();
      const stem=el.dataset.docPart||heading||"Абзац";
      const index=(seen.get(stem)||0)+1;
      seen.set(stem,index);
      const id=stem+"#"+index;
      const candidate = el.cloneNode(true);
      el.dataset.block=id;
      el.dataset.base=blockFingerprint(candidate);
      const blank = blankBlock(el);
      el.replaceWith(blank);
      blank.dataset.block=id;
      blank.dataset.base=el.dataset.base;
      if(!candidate.matches(".caprini-layout")){
        blank.contentEditable="plaintext-only";
        if(!blank.isContentEditable) blank.contentEditable="true";
      }
      const edit=edits?.get(id);
      if(edit){
        const changed=edit.base!==el.dataset.base||edit.caseKey!==rendered.caseKey;
        if(changed)blockConflicts.push({doc,id,el:blank,edit,title:sheet.dataset.title,label:stem});
        restoreBlock(blank, edit.html, candidate);
        blank.classList.toggle("block-conflict",changed);
        blank.dataset.modified="true";
      }
      compareBlock(blank, candidate, id, draft => {
        edits?.delete(id);
        blockConflicts=blockConflicts.filter(conflict=>conflict.doc!==doc||conflict.id!==id);
        draft.classList.remove("block-conflict");
        draft.closest(".comparison").querySelector(".comparison-conflict")?.remove();
        commitBlock(draft);
        renderBlockConflicts();
      });
      if(openCandidates.get(sheet.dataset.key)?.has(id))blank.previousElementSibling.open=true;
      if(mode==="hist"&&blank.classList.contains("block-conflict")){
        const row=blank.closest(".comparison");
        const actions=document.createElement("div");
        actions.className="comparison-conflict";
        const candidatePanel=row.querySelector(".candidate");
        candidatePanel.open=true;
        actions.append(
          reviewButton("Оставить мою правку",()=>{
            const currentEdit=edits.get(id);
            currentEdit.base=blank.dataset.base;
            currentEdit.caseKey=rendered.caseKey;
            blockConflicts=blockConflicts.filter(item=>item.doc!==doc||item.id!==id);
            blank.classList.remove("block-conflict");
            actions.remove();
            renderBlockConflicts();
            blank.focus({preventScroll:true});
          }),
          reviewButton("Взять новый вариант",()=>candidatePanel.querySelector(".accept-block").click())
        );
        row.append(actions);
      }
    });
    for(const [id,edit] of edits||[]){
      if(![...sheet.querySelectorAll("[data-block]")].some(el=>el.dataset.block===id))
        blockConflicts.push({doc,id,edit,title:sheet.dataset.title,label:edit.label});
    }
  });
  for(const [doc,edits] of docEdits){
    if(doc.startsWith(mode+"/")&&!present.has(doc)){
      for(const [id,edit] of edits)blockConflicts.push({doc,id,edit,title:edit.title,label:edit.label});
    }
  }
  if(!parts.length){
    const empty=document.createElement("div");
    empty.className="empty";
    empty.textContent=mode==="exam"?"Добавьте осмотр в карточке случая.":"Выберите операцию, чтобы собрать документы.";
    docs.append(empty);
  }
  buildNav(anchor);
  renderBlockConflicts();
  const issues=rendered.issues.length;
  setStatus(parts.length?parts.length+" "+plural(parts.length,"документ","документа","документов")
    +(mode==="exam"?(issues?" · К проверке "+issues:" · Сверьте черновик"):""):"");
  document.querySelectorAll("[data-view=docs]").forEach(b=>b.textContent=parts.length?"Документы · "+parts.length:"Документы");
}
function generate(){
  renderLibraryFields();
  clearTimeout(timer); timer=null;
  const current=currentSheet();
  const anchor=current?{key:current.dataset.key,offset:current.getBoundingClientRect().top-readingLine()}:null;
  const {c,ops}=prepare();
  const issues=mode==="exam"?examMissing(c):(ops.length?missingItems(c,ops):[]);
  rendered={c,ops,issues,caseKey:JSON.stringify([c.fio,c.card,c.dob])};
  updateHints(c,ops,issues);
  const caprini=mode==="hist"?capriniAssessment(c):null;
  if(caprini)showCaprini(caprini);
  const parts=mode==="exam"?exams.map((ex,i)=>buildExamDoc(c,ops,ex,i,exams[i-1])):ops.length
    ?(c.consult?buildConsults(c):[]).concat([buildPrimary(c,ops),buildPreop(c,ops),buildProtocol(c,ops)],
      buildExams(c,ops),[buildDischarge(c,ops,1),buildDischarge(c,ops,2),buildCaprini(c,caprini)])
    :[];
  showParts(parts,anchor);
}
function schedule(){
  clearTimeout(timer);
  timer=setTimeout(generate,180);
}
function flushPreview(){
  if(timer!==null)generate();
}
const INPUT_IDS=["fio","card","dob","dop","sex","blood","height","weight","allergy","habits","past","therapy","heredity","implHist","concom","compl","anamnesis","labs",
 "anest","overnight","nights","implBrand","implVol","implRef","implSnR","implSnL","lipoInf","lipoAsp","chronic",...VITAL_IDS,
 "tOpStart","tOpEnd","tPrimary","tPreop","tEve","tMor","tDay","tDisch","consult","dConsult",
 "bloodLoss","opComplications","phone","abxOp","abx","abxOut","rehab","doctor","assistant","position","nurse","anesth","anesNurse",
 "doctor2","position2","phone2","assistant2","dConsult2",
 "customName","customDx","customDxCode","customProtocol","customDept","customUrgency","customAnest","customService",
 "customComplaint","customMorbi","customLocal","customPost","customRec",
 "extName","extPos","extOp","extCode","extDur","extAsst","extDiag","extComplaint","extLocal","extProto","extRec"];
INPUT_IDS.forEach(id=>{$(id).addEventListener("input",schedule);$(id).addEventListener("change",schedule);});
selectOptions($("capriniSurgery"),[["","Не указано"],...CAPRINI_FACTORS
  .filter(([, , ,group])=>group==="surgery").map(([id,label,points])=>[id,label+" (+"+points+")"])]);
$("capriniFactors").innerHTML=CAPRINI_FACTORS
  .filter(([, , ,group])=>group!=="auto"&&group!=="surgery")
  .map(([id,label,points,group])=>'<label class="optchk"><input type="checkbox" value="'+id+'"'
    +(group?' name="'+group+'"':'')+'> <span>'+esc(label)+'</span><span class="caprini-points">+'+points+'</span></label>').join("");
$("secCaprini").addEventListener("change",e=>{
  if(e.target.checked&&e.target.name==="bedrest")
    for(const input of $("capriniFactors").querySelectorAll('input[name="bedrest"]'))
      if(input!==e.target)input.checked=false;
  schedule();
});
const TEMPLATE_FIELDS=["opComplications","bloodLoss","allergy","therapy"];
for(const id of ["opFindings","anamFields"]){
  $(id).addEventListener("click",e=>{
    const button=e.target.closest("button[data-field]");
    if(!button)return;
    const field=$(button.dataset.field);
    field.value=button.value;
    field.dataset.recorded="1";
    generate();
  });
  for(const type of ["input","change"]){
    $(id).addEventListener(type,e=>{
      if(TEMPLATE_FIELDS.includes(e.target.id))e.target.dataset.recorded="1";
    });
  }
}
$("docs").addEventListener("paste",e=>{
  const editor=e.target.closest("[contenteditable]");
  if(editor?.contentEditable!=="true")return;
  e.preventDefault();
  document.execCommand("insertText",false,e.clipboardData.getData("text/plain"));
});
$("docs").addEventListener("drop",e=>{
  if(e.target.closest("[contenteditable]"))e.preventDefault();
});
$("docs").addEventListener("input",e=>{
  const el=e.target.closest("[data-block]");
  if(el)commitBlock(el);
});
function commitBlock(el){
  const sheet=el.closest(".sheet"), doc=mode+"/"+sheet.dataset.key, id=el.dataset.block;
  if(!docEdits.has(doc))docEdits.set(doc,new Map());
  const edits=docEdits.get(doc), previous=edits.get(id);
  if(el.innerHTML===el.dataset.empty){
    edits.delete(id);
    delete el.dataset.modified;
    if(!edits.size)docEdits.delete(doc);
    blockConflicts=blockConflicts.filter(x=>x.doc!==doc||x.id!==id);
    el.classList.remove("block-conflict");
    el.closest(".comparison").querySelector(".comparison-conflict")?.remove();
    renderBlockConflicts();
    return;
  }
  edits.set(id,{base:previous?.base??el.dataset.base,caseKey:previous?.caseKey??rendered.caseKey,html:el.innerHTML,title:sheet.dataset.title,label:id.split("#")[0]});
  const pending=blockConflicts.find(x=>x.doc===doc&&x.id===id);
  if(pending)pending.edit=edits.get(id);
  el.dataset.modified="true";
  if(mode==="hist"&&!$("exportProblem").hidden)showExportProblem(exportBlocker());
}
function regenerate(){generate();toast("Документы обновлены");}
$("gen").addEventListener("click",regenerate);
$("libraryFields").addEventListener("input",schedule);
window.addEventListener("beforeunload",e=>{if(docEdits.size){e.preventDefault();e.returnValue="";}});
$("togglePanel").addEventListener("click",()=>document.body.classList.toggle("collapsed"));
const mobilePositions={data:null,docs:null};
function setMobileView(view){
  const current=document.body.dataset.mobile;
  if(mode==="hist"&&view!==current&&compactReader.matches){
    mobilePositions[current]={top:(current==="docs"?preview:dataScroller).scrollTop};
    if(current==="docs"&&docSheets[0]?.getBoundingClientRect().top<=readingLine()+1){
      const sheet=currentSheet();
      if(sheet)Object.assign(mobilePositions.docs,{key:sheet.dataset.key,offset:sheet.getBoundingClientRect().top-readingLine()});
    }
  }
  document.body.dataset.mobile=view;
  if(mode==="hist"&&view!==current&&compactReader.matches){
    const saved=mobilePositions[view];
    const sheet=docSheets.find(item=>item.dataset.key===saved?.key);
    if(sheet)jumpToDoc(sheet,saved.offset);
    else (view==="docs"?preview:dataScroller).scrollTo({top:saved?.top??0,behavior:"instant"});
  }
  if(view==="docs")scheduleDocNav();
  document.querySelectorAll("[data-view]").forEach(btn=>btn.setAttribute("aria-pressed",String(btn.dataset.view===view)));
}
document.querySelector(".mobile-view").addEventListener("click",e=>{
  const btn=e.target.closest("[data-view]");
  if(!btn)return;
  if(btn.dataset.view==="docs")flushPreview();
  setMobileView(btn.dataset.view);
  if(mode==="exam")window.scrollTo(0,0);
});
function trackKeyboard(){
  const viewport=window.visualViewport;
  const field=document.activeElement;
  const editing=field?.matches("input:not([type=checkbox]):not([type=radio]),textarea,[contenteditable]");
  const open=!!(compactReader.matches&&editing&&viewport&&innerHeight-viewport.height>120);
  const wasOpen=document.body.classList.contains("keyboard-open");
  document.body.classList.toggle("keyboard-open",open);
  if(open)document.body.style.setProperty("--history-viewport",viewport.height+"px");
  else document.body.style.removeProperty("--history-viewport");
  if(open&&!wasOpen&&mode==="hist")field.scrollIntoView({block:"center",behavior:"instant"});
}
window.visualViewport?.addEventListener("resize",trackKeyboard);
document.addEventListener("focusin",trackKeyboard);
document.addEventListener("focusout",()=>requestAnimationFrame(trackKeyboard));
function jumpToField(id){
  let field=$(id);
  if(field?.hidden&&field.dataset.for)field=$(field.dataset.for);
  if(!field)return;
  document.body.classList.remove("collapsed");
  setMobileView("data");
  for(let node=field;node;node=node.parentElement){
    if(node.matches("details"))node.open=true;
    if(node.classList.contains("opgroup"))node.classList.remove("collapsed");
  }
  if(field.matches("details"))field=field.querySelector(":scope > summary")||field;
  if(["lipoZones","ops2List","recMed","exList"].includes(id))field=field.querySelector("input,button")||field;
  field.scrollIntoView({behavior:"smooth",block:"center"});
  field.focus({preventScroll:true});
}
document.querySelector(".case-links").addEventListener("click",e=>{
  const button=e.target.closest("[data-jump]");
  if(button)jumpToField(button.dataset.jump);
});

/* вставка из буфера: анамнез (например, из осмотра терапевта) и результаты обследования */
function pasteInto(id,okMsg){
  return async()=>{
    try{
      const txt=(await navigator.clipboard.readText()).trim();
      if(!txt){toast("Буфер обмена пуст","warn");return;}
      $(id).value=txt; schedule(); toast(okMsg);
    }catch(e){
      $(id).focus(); toast("Браузер не дал прочитать буфер – нажмите Ctrl+V в поле","warn");
    }
  };
}
$("pasteAnam").addEventListener("click",pasteInto("anamnesis","Анамнез вставлен"));
$("pasteLabs").addEventListener("click",pasteInto("labs","Результаты обследования вставлены"));
$("clearAnam").addEventListener("click",()=>{$("anamnesis").value="";schedule();$("anamnesis").focus();});
$("clearLabs").addEventListener("click",()=>{$("labs").value="";schedule();$("labs").focus();});

/* «Новый пациент»: очищаем значения текущего случая */
const PATIENT_DEFAULTS={fio:"",card:"",dob:"",height:"",weight:"",anamnesis:"",labs:"",tOpEnd:"",
  customName:"",customDx:"",customDxCode:"",customProtocol:"",customDept:"",customUrgency:"",customAnest:"",customService:"",
  customComplaint:"",customMorbi:"",customLocal:"",customPost:"",customRec:"",
  extName:"",extPos:"Врач - акушер-гинеколог",extOp:"",extCode:"",extDur:"60",extAsst:"",extDiag:"",extComplaint:"",extLocal:"",extProto:"",extRec:"",extTpl:"",
  implVol:"",implRef:"",implSnR:"",implSnL:"",lipoInf:"",lipoAsp:"",dConsult:"",
  blood:"",sex:"auto",habits:"",past:"",
  heredity:"",implHist:"",concom:"",compl:"",chronic:"",
  dConsult2:"",nights:"1",anest:"auto",opFilter:"",capriniSurgery:"",
  implBrand:"",position:POS_PLAST,position2:POS_PLAST,tOpStart:"10:00",tPrimary:"09:00",
  tPreop:"09:30",tEve:"20:00",tMor:"10:00",tDay:"12:00",
  abxOp:"",abx:"",abxOut:"",recSearch:""};
$("newPatient").addEventListener("click",()=>{
  if((docEdits.size||val("fio")||val("card")||val("labs")||val("anamnesis")||val("customName")||val("customProtocol"))
    &&!confirm("Начать новый случай? Текущие данные и правки будут очищены."))return;
  mobilePositions.data=null;
  mobilePositions.docs=null;
  docEdits.clear();
  dxRecords.clear();
  Object.entries(PATIENT_DEFAULTS).forEach(([id,v])=>$(id).value=v);
  TEMPLATE_FIELDS.forEach(id=>{
    const field=$(id);
    field.value=field.defaultValue;
    delete field.dataset.recorded;
  });
  VITAL_IDS.forEach(id=>$(id).value=$(id).defaultValue);
  /* операции, зоны, параметры, второй врач, ночёвка, приём – всё с нуля */
  document.querySelectorAll("#ops input,#lipoZones input").forEach(i=>i.checked=false);
  $("capriniFactors").querySelectorAll("input:checked").forEach(input=>input.checked=false);
  Object.keys(optVals).forEach(k=>delete optVals[k]); ops2Sel.clear();
  ["overnight","consult","doc2On","rehab"].forEach(id=>$(id).checked=false);
  delete $("tDisch").dataset.dirty; prevAnyBig=false;
  resetLibraryFields();
  Object.values(HEADER_FIELDS).forEach(id=>$(id).value="");
  headerSettings={...CLINIC_HEADER}; applyHeaderSettings();
  for(const id of ["doctor","assistant","nurse","anesth","anesNurse","phone","doctor2","assistant2","phone2"]) $(id).value="";
  clearAutoEdits(); extOn=false; renderExt(); resetRecState();
  customOn=false; $("customExtra").open=false; renderCustomOperation();
  $("exOpDate").value=""; exams=mode==="exam"?[newExam()]:[]; if(mode==="exam")renderExams();
  $("opFilter").dispatchEvent(new Event("input"));
  onOpsChange();
  $("dop").value=localISO(new Date());
  generate();
  $("fio").closest("details").open=true;$("fio").focus();
  toast("Форма очищена – новый пациент");
});


for (const select of document.querySelectorAll("select[data-role]")) {
  const input = $(select.dataset.for);
  select.hidden = true;
  input.hidden = false;
  for (const label of document.querySelectorAll('label[for="'+select.id+'"]')) label.htmlFor = input.id;
  for (const button of document.querySelectorAll('[data-jump="'+select.id+'"]')) button.dataset.jump = input.id;
  input.addEventListener("input",schedule);
}
$("dlPos").innerHTML=POSITIONS.map(x=>'<option value="'+esc(x)+'">').join("");
document.addEventListener("keydown",e=>{
  if(!(e.ctrlKey||e.metaKey))return;
  if(e.key==="Enter"){e.preventDefault();regenerate();}
  else if(e.code==="KeyS"){e.preventDefault();$("docxBtn").click();}
  else if(e.code==="KeyP"){e.preventDefault();$("printBtn").click();}
});

function docBodies(){
  return [...document.querySelectorAll("#docs .docbody")]
    .filter(body=>!body.closest(".caprini-sheet")||body.querySelector("[data-modified]"))
    .map(exportBody);
}

/* ================= DOCX-экспорт (офлайн, настоящие разрывы страниц) ================= */

const RPR_BASE='<w:rFonts w:ascii="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>';
function blocksOf(bodyEl){
  const out=[];
  bodyEl.childNodes.forEach(n=>{
    if(n.nodeType===1&&/^(P|DIV|H[1-6]|LI|TABLE)$/.test(n.tagName))out.push(n);
    else if(n.nodeType===1&&/^(UL|OL)$/.test(n.tagName))n.querySelectorAll("li").forEach(li=>out.push(li));
    else if((n.nodeType===3&&n.textContent.trim())||(n.nodeType===1&&n.tagName!=="BR")){
      const w=document.createElement("p");w.appendChild(n.cloneNode(true));out.push(w);
    }
  });
  return out;
}
const CAPRINI_WORD_WIDTH=15250;
const WORD_TABLE_END='<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>'
  +'<w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>';
function wordCapriniParagraph(el,bold=false,center=false){
  const size=el.style.fontSize==="11pt"?22:19;
  const margin=parseFloat(el.style.marginTop)>0?100:0;
  const after=el.tagName==="P"?20:0;
  const line=size===22?250:210;
  const align=center||el.style.textAlign==="center"?'<w:jc w:val="center"/>':"";
  return '<w:p><w:pPr><w:spacing w:before="'+margin+'" w:after="'+after+'" w:line="'+line+'" w:lineRule="exact"/>'
    +align+'</w:pPr>'+wrunsOf(el,bold,false,size)+'</w:p>';
}
function wordCapriniTable(table){
  const columns=[6550,900,350,6550,900];
  const borders="<w:tcBorders>"+["top","left","bottom","right"]
    .map(edge=>'<w:'+edge+' w:val="single" w:sz="4" w:color="444444"/>').join("")+"</w:tcBorders>";
  const props='<w:tblPr><w:tblW w:w="'+CAPRINI_WORD_WIDTH+'" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
    +'<w:tblCellMar><w:top w:w="10" w:type="dxa"/><w:bottom w:w="10" w:type="dxa"/>'
    +'<w:left w:w="65" w:type="dxa"/><w:right w:w="65" w:type="dxa"/></w:tblCellMar></w:tblPr>';
  const grid='<w:tblGrid>'+columns.map(w=>'<w:gridCol w:w="'+w+'"/>').join("")+'</w:tblGrid>';
  const sides=[...table.rows[0].cells].map(cell=>[...cell.children].flatMap(el=>
    el.matches("table")?[...el.rows].map(row=>[...row.cells]):[[el]]
  ));
  function cell(el,width,span=1,center=false){
    const header=el?.tagName==="TH";
    const style=(span===2?'<w:gridSpan w:val="2"/>':"")+(el&&span===1?borders:"");
    const content=el?wordCapriniParagraph(el,header,center||header):WORD_TABLE_END;
    return '<w:tc><w:tcPr><w:tcW w:w="'+width+'" w:type="dxa"/>'+style
      +'<w:vAlign w:val="center"/></w:tcPr>'+content+'</w:tc>';
  }
  function rowSide(entries){
    if(entries?.length===2)return cell(entries[0],columns[0])+cell(entries[1],columns[1],1,true);
    return cell(entries?.[0],columns[0]+columns[1],2);
  }
  const rows=Array.from({length:Math.max(...sides.map(s=>s.length))},(_,i)=>
    '<w:tr><w:trPr><w:cantSplit/></w:trPr>'
    +rowSide(sides[0][i])+cell(null,columns[2])+rowSide(sides[1][i])+'</w:tr>'
  ).join("");
  return '<w:tbl>'+props+grid+rows+'</w:tbl>';
}
function wordSection(landscape=false){
  const size=landscape?'<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>':'<w:pgSz w:w="11906" w:h="16838"/>';
  const margin=landscape?'<w:pgMar w:top="680" w:right="794" w:bottom="680" w:left="794" w:header="340" w:footer="340" w:gutter="0"/>':
    '<w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1418" w:header="708" w:footer="708" w:gutter="0"/>';
  return '<w:sectPr>'+(landscape?'<w:type w:val="nextPage"/>':"")+size+margin+'</w:sectPr>';
}
function bodyToWordML(bodyEl,breakBefore,sectionEnd){
  let out="";
  const blocks=blocksOf(bodyEl);
  blocks.forEach((p,i)=>{
    const st=(p.getAttribute("style")||"")+";"+(p.getAttribute("align")?"text-align:"+p.getAttribute("align"):"");
    let ppr=(breakBefore&&i===0?'<w:pageBreakBefore/>':'')+'<w:spacing w:before="0" w:after="0" w:line="264" w:lineRule="auto"/><w:ind w:left="-851"/>';
    if(/text-align:\s*center/.test(st))ppr+='<w:jc w:val="center"/>';
    else if(/text-align:\s*right/.test(st))ppr+='<w:jc w:val="right"/>';
    else if(/text-align:\s*justify/.test(st))ppr+='<w:jc w:val="both"/>';
    let runs=wrunsOf(p,false,false);
    if(!runs)runs='<w:r><w:rPr>'+RPR_BASE+'<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>';
    if(sectionEnd&&i===blocks.length-1)ppr+=wordSection();
    out+='<w:p><w:pPr>'+ppr+'</w:pPr>'+runs+'</w:p>';
  });
  return out;
}
function capriniToWordML(bodyEl){
  return blocksOf(bodyEl).map(el=>{
    if(el.classList.contains("caprini-layout"))return wordCapriniTable(el)+WORD_TABLE_END;
    return el.textContent.trim()?wordCapriniParagraph(el):"";
  }).join("");
}
function buildDocxBlob(){
  const bodies=docBodies();
  if(!bodies.length)return null;
  const hasCaprini=bodies.at(-1).classList.contains("word-caprini");
  const bodyXml=bodies.map((b,i)=>b.classList.contains("word-caprini")?capriniToWordML(b)
    :bodyToWordML(b,i>0,hasCaprini&&i===bodies.length-2)).join("");
  const documentXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    +'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    +'<w:body>'+bodyXml+wordSection(hasCaprini)+'</w:body></w:document>';
  const contentTypes='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    +'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    +'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    +'<Default Extension="xml" ContentType="application/xml"/>'
    +'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    +'</Types>';
  const rels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    +'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    +'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    +'</Relationships>';
  return zipStore([
    {name:"[Content_Types].xml", data:contentTypes},
    {name:"_rels/.rels", data:rels},
    {name:"word/document.xml", data:documentXml}
  ]);
}
/* --- минимальный ZIP (stored) + CRC32 --- */
const CRC_T=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(u8){let c=0xFFFFFFFF;for(let i=0;i<u8.length;i++)c=CRC_T[(c^u8[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
function zipStore(files){
  const enc=new TextEncoder();
  const parts=[],central=[];let off=0;
  const push=u8=>{parts.push(u8);off+=u8.length;};
  const u16=n=>new Uint8Array([n&255,(n>>8)&255]);
  const u32=n=>new Uint8Array([n&255,(n>>8)&255,(n>>16)&255,(n>>24)&255]);
  const now=new Date();
  const dosTime=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
  const dosDate=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  files.forEach(f=>{
    const name=enc.encode(f.name), data=typeof f.data==="string"?enc.encode(f.data):f.data;
    const crc=crc32(data), hdrOffset=off;
    push(u32(0x04034b50));push(u16(20));push(u16(0x0800));push(u16(0));push(u16(dosTime));push(u16(dosDate));
    push(u32(crc));push(u32(data.length));push(u32(data.length));push(u16(name.length));push(u16(0));
    push(name);push(data);
    central.push({name,crc,size:data.length,offset:hdrOffset});
  });
  const cdStart=off;
  central.forEach(f=>{
    push(u32(0x02014b50));push(u16(20));push(u16(20));push(u16(0x0800));push(u16(0));push(u16(dosTime));push(u16(dosDate));
    push(u32(f.crc));push(u32(f.size));push(u32(f.size));push(u16(f.name.length));
    push(u16(0));push(u16(0));push(u16(0));push(u16(0));push(u32(0));push(u32(f.offset));
    push(f.name);
  });
  const cdSize=off-cdStart;
  push(u32(0x06054b50));push(u16(0));push(u16(0));push(u16(central.length));push(u16(central.length));
  push(u32(cdSize));push(u32(cdStart));push(u16(0));
  return new Blob(parts,{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
}
/* имя файла: «ПАФ-7049 Николенко Ирина Александровна блефаропластика верхних век, ментопластика Мороз Сорвин.docx»
   длинный перечень операций сокращается до коротких названий, при необходимости – обрезается */
/* короткие названия для имени файла (как в архиве: «веки», «ЭМЖ», «риносепто»…) */
const SHORT_OP={frontal:"фронтальный лифтинг",smas:"SMAS-лифтинг",platysma:"платизмопластика",temporal:"височный лифтинг",forehead:"лобно-височный лифтинг",bullhorn:"булхорн",
  cheek_lift:"чек-лифтинг",threads:"нити",co2:"CO2-шлифовка",mentoplasty:"ментопластика",
  blef_up:"верхние веки",blef_low:"нижние веки",blef_low_myo:"нижние веки с миопексией",blef_trans:"трансконъюнктивальная блефаропластика",
  pinch:"пинч",canthopexy:"кантопексия",lipofill_eye:"липофилинг",zplasty:"Z-пластика",
  rhino:"риносепто",rhino_rib:"риносепто с ребром",rhino_rev:"ревизия носа",septo:"септопластика",
  aug:"ЭМЖ",mastopexy:"Т-мастопексия",reduction:"редукционная маммопластика",mastopexy_aug:"мастопексия с ЭМЖ",reendo:"реЭМЖ",
  lipofill_breast:"липофилинг МЖ",mastopexy_cv:"циркумвертикальная мастопексия",mastopexy_rib:"мастопексия по Рибейро",
  mastopexy_circ:"циркулярная мастопексия",impl_removal:"удаление имплантов",gynecomastia:"гинекомастия",
  abdomino:"абдоминопластика",otoplasty:"отопластика",labioplasty:"лабиопластика"};
function docxName(c){
  const clean=s=>String(s).replace(/[\\/:*?"<>|\n\r\t]/g," ").replace(/\s+/g," ").trim();
  if(mode==="exam"){const sur=(c.doctors[0].name||"").split(/\s+/)[0];
    const ds=exams.map(e=>{const d=exD(e.date);return d?pad(d.getDate())+"."+pad(d.getMonth()+1):"";}).filter(Boolean).join(", ");
    return clean([c.card,c.fio||"Пациент","осмотр "+ds,/^_+$/.test(sur)?"":sur].filter(Boolean).join(" "))+".docx";}
  const ops=opList(c);
  const sorted=byName(ops);
  let opsTxt=sorted.map(o=>o.key==="lipo"?o.short:o.name).join(", ");
  if(opsTxt.length>140){
    const shorts=sorted.map(o=>o.key==="lipo"?o.short:(SHORT_OP[o.key]||lcFirst((o.label||o.name).replace(/\s*\(.*?\)/g,""))));
    opsTxt=shorts.join(", ");
    if(opsTxt.length>140){const li=sorted.findIndex(o=>o.key==="lipo");if(li>=0)shorts[li]="липосакция";opsTxt=shorts.join(", ");}
    while(opsTxt.length>140&&shorts.length>1){shorts.pop();opsTxt=shorts.join(", ")+" и др.";}
  }
  const surnames=c.doctors.map(d=>d.name.split(/\s+/)[0]).filter(s=>s&&!/^_+$/.test(s)).join(" ");
  return clean([c.card,c.fio||"Пациент",opsTxt,surnames].filter(Boolean).join(" "))+".docx";
}
$("docxBtn").addEventListener("click",()=>{
  if(!allowExport())return;
  const blob=buildDocxBlob();
  const fname=docxName(rendered.c);
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob); a.download=fname; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  toast("DOCX скачан");
});

/* ---------- Копирование в Word ---------- */
const stripBg=html=>html.replace(/background(-color)?\s*:[^";]+;?/gi,"");
function markBreak(bodyEl){
  const f=bodyEl.firstElementChild;
  if(f)f.setAttribute("style",PAGE_BREAK+(f.getAttribute("style")||""));
}
function wrapWordHtml(inner){
  return '<!DOCTYPE html><html><head><meta charset="utf-8"></head>'
       +'<body style="font-family:\'Times New Roman\',Times,serif;font-size:11pt;color:#000">'+inner+'</body></html>';
}
function plainBlock(element){
  const copy=element.cloneNode(true);
  copy.querySelectorAll("br").forEach(node=>node.replaceWith("\n"));
  copy.querySelectorAll("div, tr").forEach(node=>node.prepend("\n"));
  return copy.textContent;
}
function buildWordPayload(){
  const bodies=docBodies();
  if(!bodies.length)return null;
  const inner=bodies.map((b,i)=>{const cl=b.cloneNode(true);if(i>0)markBreak(cl);return stripBg(cl.innerHTML);}).join("");
  return {html:wrapWordHtml(inner), text:bodies.map(b=>[...b.children].map(p=>plainBlock(p)).join("\n")).join("\n\n")};
}
$("copyAll").addEventListener("click",async()=>{
  if(!allowExport())return;
  const payload=buildWordPayload();
  try{
    await navigator.clipboard.write([new ClipboardItem({
      "text/html":new Blob([payload.html],{type:"text/html"}),
      "text/plain":new Blob([payload.text],{type:"text/plain"})
    })]);
  }catch(e){
    const tmp=document.createElement("div");
    tmp.innerHTML=payload.html;
    tmp.style.cssText="position:fixed;left:-9999px";
    document.body.appendChild(tmp);
    const range=document.createRange();
    range.selectNodeContents(tmp);
    const sel=getSelection(), saved=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;
    sel.removeAllRanges(); sel.addRange(range);
    const copied=document.execCommand("copy");
    sel.removeAllRanges();
    if(saved)sel.addRange(saved);
    tmp.remove();
    if(!copied){toast("Браузер ограничил копирование. Можно скачать DOCX.","warn");return;}
  }
  toast("Документы скопированы");
});
document.addEventListener("copy",e=>{
  const sel=getSelection();
  if(!sel||!sel.rangeCount||sel.isCollapsed)return;
  const r=sel.getRangeAt(0);
  if(!$("docs").contains(r.commonAncestorContainer))return;
  const origin=r.commonAncestorContainer.nodeType===1?r.commonAncestorContainer:r.commonAncestorContainer.parentElement;
  if(origin.closest(".candidate")){
    e.preventDefault();
    return;
  }
  const box=document.createElement("div");
  box.appendChild(r.cloneContents());
  box.querySelectorAll(".doctag").forEach(t=>t.remove());
  stripReviewChrome(box);
  box.querySelectorAll(".docbody").forEach((b,i)=>{if(i>0)markBreak(b);});
  e.clipboardData.setData("text/html",wrapWordHtml(stripBg(box.innerHTML)));
  e.clipboardData.setData("text/plain",[...box.childNodes].map(node=>node.textContent).join("\n"));
  e.preventDefault();
  toast("Выделенное скопировано");
});
$("printBtn").addEventListener("click",()=>{if(allowExport())window.print();});
window.addEventListener("beforeprint",flushPreview);

/* цветовая тема интерфейса (документы всегда чёрно-белые) */
function applyTheme(t){
  document.documentElement.dataset.theme=t;
  document.querySelectorAll(".sw").forEach(s=>s.classList.toggle("on",s.dataset.t===t));
}
document.querySelectorAll(".sw").forEach(s=>s.addEventListener("click",()=>applyTheme(s.dataset.t)));

/* «не заполнено»: клик – открыть раздел и поставить курсор в поле */
$("checkText").addEventListener("click",e=>{
  const button=e.target.closest("[data-f]");
  if(button)jumpToField(button.dataset.f);
});
/* шестерёнка: цвет и подпись автора */
$("settingsBtn").addEventListener("click",e=>{e.stopPropagation();$("settingsPop").hidden=!$("settingsPop").hidden;});
document.addEventListener("click",e=>{if(!e.target.closest("#settingsPop,#settingsBtn"))$("settingsPop").hidden=true;});

/* ================= быстрый выбор, выбранные операции, сценарий, подсказки ================= */
/* выбранные операции – чипами над списком (видно, даже если группы свёрнуты); × снимает */
function renderSelChips(){
  const keys=cardInputs().filter(i=>i.checked).map(i=>i.value).sort((a,b)=>(OPS[a].nord??OPS[a].order)-(OPS[b].nord??OPS[b].order));
  const lbl=k=>k==="lipo"?"Липосакция"+(lipoZoneIds().length?": "+lipoZoneIds().map(id=>LIPO_ZONE_BY_ID[id].label.split(" (")[0].toLowerCase()).join(", "):" (зоны не выбраны)"):OPS[k].label;
  const other=[customName(),extOn?val("extOp"):""].filter(Boolean);
  $("selOps").innerHTML=keys.map(k=>'<span class="selchip" data-k="'+k+'"><span class="t">'+esc(lbl(k))+'</span><button type="button" title="Убрать операцию" data-k="'+k+'">×</button></span>').join("")
    +other.map(label=>'<span class="selchip"><span class="t">'+esc(label)+'</span></span>').join("");
  $("selOps").hidden=!keys.length&&!other.length;
}
$("selOps").addEventListener("click",e=>{
  const b=e.target.closest("button[data-k]");
  if(b){const i=cardInputs().find(x=>x.value===b.dataset.k);if(i){i.checked=false;if(i.value==="lipo")document.querySelectorAll("#lipoZones input").forEach(z=>z.checked=false);}onOpsChange();return;}
  const c=e.target.closest(".selchip"); if(!c)return;
  const w=opsBox.querySelector('.op-wrap[data-k="'+c.dataset.k+'"]'); if(!w)return;
  $("secOps").open=true;
  const g=w.closest(".opgroup"); g.classList.remove("collapsed"); g.dataset.user="1";
  w.scrollIntoView({behavior:"smooth",block:"center"});
});
/* сценарий госпитализации: наркоз + ночь / наркоз, одним днём / местная, одним днём */
const SCEN={night:{overnight:true,anest:"auto"},day:{overnight:false,anest:"auto"},local:{overnight:false,anest:"local"}};
$("scen").addEventListener("click",e=>{
  const b=e.target.closest("button[data-sc]"); if(!b)return;
  const v=SCEN[b.dataset.sc];
  $("overnight").checked=v.overnight;
  $("anest").value=v.anest==="auto"&&customName()&&!selKeys().length&&!extOn?"general":v.anest;
  delete $("tDisch").dataset.dirty; updateDischDefault(); updatePanels(); schedule();
});
function renderScen(){
  const ov=$("overnight").checked, an=$("anest").value;
  const cur=an==="auto"&&customName()&&!selKeys().length&&!extOn&&!ov?"":an==="local"&&!ov?"local":(ov?"night":"day");
  document.querySelectorAll("#scen button").forEach(b=>b.classList.toggle("on",b.dataset.sc===cur));
}

/* =====================================================================
   РЕЖИМ «ОСМОТР»: отдельные осмотры (плановый, с жалобами, перевязка, неявка),
   графы собираются облачками; подсказки – по выбранным в разделе «Операции» операциям
   ===================================================================== */
let mode="hist";                 /* при запуске всегда «История болезни» */
let exams=[], exSeq=0;
const EX_FIELDS=["compl","morbi","local","dx","done","rec","concl"];
const EX_LABEL={compl:"Жалобы",morbi:"Анамнез заболевания",local:"Локальный статус",dx:"Возможные осложнения",done:"Выполнено",rec:"Рекомендовано",concl:"Заключение"};
const gx=(t,c)=>String(t).replace(/\{([^|{}]*)\|([^|{}]*)\}/g,(m,f,mm)=>c.sex==="m"?mm:f);
const isoDate=d=>localISO(d);
const exD=s=>s?new Date(s+"T00:00:00"):null;
function nowHM(){const d=new Date(),m=Math.floor((d.getHours()*60+d.getMinutes())/5)*5;return minToHM(m);}
function newExam(){
  const vit=Object.fromEntries(Object.entries(VITAL_FIELDS.adm).map(([key,id])=>[key,$(id).defaultValue]));
  const ex={id:++exSeq,type:"plan",date:isoDate(new Date()),time:nowHM(),zone:"",area:"",side:"both",
    sel:{},cus:{},more:{},diagnoses:new Map(),services:new Map(),vit,
    next:{on:false,date:"",time:"10:00"},prevLine:true,open:true};
  EX_FIELDS.forEach(f=>{ex.sel[f]=[];ex.cus[f]=[];});
  applyPreset(ex,"plan");
  return ex;
}
/* зоны и ключи выбранных операций – по ним подсказки идут первыми */
function exCtx(ops){
  const st=ops.filter(o=>!o.ext);
  const zones=[...new Set(st.map(o=>o.zone).filter(z=>EX_AREAS[z]))];
  return {zones,keys:st.flatMap(o=>[o.key,o.base])};
}
function exScore(ch,ctx){
  if(ch.ops&&ch.ops.some(k=>ctx.keys.includes(k)))return 3;
  if(ch.z==="all")return 1;
  return ch.z.some(z=>ctx.zones.includes(z))?2:0;
}
function exFixZone(ex,ctx){
  if(!ex.zone||!EX_AREAS[ex.zone]||(ctx.zones.length&&!ctx.zones.includes(ex.zone)))ex.zone=ctx.zones[0]||"";
  const A=EX_AREAS[ex.zone]||[];
  if(!A.some(a=>a.id===ex.area))ex.area=A.length?A[0].id:"";
  const a=A.find(x=>x.id===ex.area);
  if(!a||(!a.r&&ex.side!=="both"))ex.side="both";
}
function applyPreset(ex,type){
  ex.type=type;
  for(const f of ["morbi","concl"]){
    const previous=ex.preset?.[f]||[];
    const preserved=ex.sel[f].filter(id=>!previous.includes(id));
    ex.sel[f]=[...new Set(preserved.concat(EX_PRESET[type][f]||[]))];
  }
  ex.preset=EX_PRESET[type];
  ex.applied=new Set();
}
/* отметить облачко с учетом взаимоисключений и связок (осложнение тянет статус, манипуляцию, назначение и срок явки) */
function exPick(ex,f,id){
  const s=new Set(ex.sel[f]), ch=EX_CHIP[id];
  const drop=pred=>[...s].forEach(o=>{if(o!==id&&pred(EX_CHIP[o]))s.delete(o);});
  if(s.has(id)){s.delete(id);ex.applied.delete(id);ex.sel[f]=EX_CHIPS.filter(c=>s.has(c.id)).map(c=>c.id);return;}
  s.add(id);
  if(ch.x&&/none$/.test(ch.x))drop(()=>true);
  else{drop(o=>o.x&&/none$/.test(o.x));
    if(ch.x==="ph")drop(o=>o.p);
    else if(ch.x)drop(o=>o.x===ch.x);
    if(ch.p)s.delete("n_noanswer");}
  ex.sel[f]=EX_CHIPS.filter(c=>s.has(c.id)).map(c=>c.id);
}
function exSuggestions(ex){
  const choices=ex.sel.dx.map(id=>EX_CHIP[id]).filter(ch=>(ch.link||ch.next)&&!ex.applied.has(ch.id));
  return choices.map(ch=>{
    const items=Object.entries(ch.link||{}).filter(([f])=>f!=="done").flatMap(([f,ids])=>ids
      .filter(id=>!ex.sel[f].includes(id)).map(id=>EX_LABEL[f]+": "+EX_CHIP[id].t));
    if(ch.next&&!ex.next.on)items.push("Явка через "+ch.next+" дн.");
    if(!items.length)return "";
    return '<div class="exam-suggestion"><p>'+esc(items.join(" · "))+'</p><button type="button" class="tbtn" data-act="applySuggestion" data-dx="'+ch.id+'">Применить</button></div>';
  }).join("");
}
const exOrdered=(ex,f)=>EX_CHIPS.filter(c=>c.f===f&&ex.sel[f].includes(c.id));
function exArea(ex){const a=(EX_AREAS[ex.zone]||[]).find(x=>x.id===ex.area);if(!a)return "";return ex.side==="r"&&a.r?a.r:(ex.side==="l"&&a.l?a.l:a.both);}
/* ---------- текст граф ---------- */
function exComplaints(c,ex){
  if(ex.type==="noshow")return "-";
  const ch=exOrdered(ex,"compl"), area=exArea(ex), a=ch.filter(x=>x.a).map(x=>x.t), parts=[];
  if(a.length)parts.push(a.join(", ")+(area?" "+area:""));
  ch.filter(x=>!x.a).forEach(x=>parts.push(gx(x.t,c)));
  return parts.concat(ex.cus.compl).join(", ")||"-";
}
function exMorbi(c,ops,ex,prev){
  const od=exD($("exOpDate").value), st=ops.filter(o=>!o.ext);
  let s=["оперативное лечение от "+(od?fmtDMY(od):"__.__.____")+(st.length?" – "+opNames(st):"")]
    .concat(exOrdered(ex,"morbi").map(x=>gx(x.t,c)),ex.cus.morbi).join(", ")+".";
  if(prev&&ex.prevLine&&!administrativeVisit(prev)){
    const pd=exD(prev.date), recs=exOrdered(prev,"rec").map(x=>x.t).concat(prev.cus.rec);
    s+=" "+(pd?fmtDMY(pd):"")+" "+gx("{осмотрена|осмотрен}",c)+(recs.length?", назначено: "+recs.join("; "):"")
      +(prev.next.on&&prev.next.date?". Явка назначена на "+fmtDMY(exD(prev.next.date))+(prev.next.time?" в "+prev.next.time:""):"")+".";
  }
  return s;
}
function exLocal(c,ex){
  if(ex.type==="noshow")return gx("осмотр не проводился – {пациентка на осмотр не явилась|пациент на осмотр не явился}",c);
  const ch=exOrdered(ex,"local"), area=exArea(ex), a=ch.filter(x=>x.a).map(x=>x.t), parts=[];
  if(a.length)parts.push(a.join(", ")+(area?" в области "+area:""));
  ch.filter(x=>!x.a).forEach(x=>parts.push(gx(x.t,c)));
  return ucFirst(parts.concat(ex.cus.local).join(", "))||BLANK;
}
function visitRecords(ex){
  if(!ex.diagnoses.has(ex.type))ex.diagnoses.set(ex.type,new Map());
  return ex.diagnoses.get(ex.type);
}
const visitRows=ex=>[...visitRecords(ex).values()];
function visitServices(ex){
  if(!ex.services.has(ex.type))ex.services.set(ex.type,new Map());
  return ex.services.get(ex.type);
}
function visitServiceHtml(ex){
  const items=[...visitServices(ex).values()];
  return '<div class="exf"><div class="exl">Услуги текущего визита</div>'+
    items.map(x=>'<div class="coding-row"><span>'+esc(x.title+" · "+(x.classification?x.code:"код к сверке"))+
      '</span><button type="button" class="tbtn" data-act="visitService" data-edit="'+escAttr(x.id)+'">Изменить</button></div>').join("")+
    '<button type="button" class="tbtn" data-act="visitService">Добавить услугу</button></div>';
}
function visitMain(ex){
  const rows=visitRows(ex);
  return rows.find(x=>x.role==="primary")||rows.find(x=>x.role==="reason");
}
function visitDiagnosisEditor(ops,ex,chip,existing=null){
  const raw=chip?EX_CHIP[chip].t:"";
  const pieces=raw.match(/^([A-Z]\d{2}(?:\.[A-Z0-9]+)?)\s+(.*)$/);
  const defRole=visitMain(ex)?(chip?"complication":"concom")
    :["plan","control","dress","refusal"].includes(ex.type)?"reason":"primary";
  const phrases={plan:"Плановое наблюдение после операции",control:"Контроль после завершения лечения",
    dress:"Послеоперационный уход",refusal:"Отказ от вмешательства при состоявшемся визите"};
  openDiagnosis(ops,{role:defRole,visit:ex,visitType:ex.type,
    text:pieces?.[2]||(!visitMain(ex)?phrases[ex.type]||"":""),
    hint:pieces?"Код прежнего шаблона для сверки — "+pieces[1]:"",
    site:chip?exArea(ex):"",...existing});
}
function visitCodingHtml(ex){
  const rows=visitRows(ex), selected=ex.sel.dx.filter(id=>id!=="dx_none");
  return '<div class="exf"><div class="exl">Кодирование текущего визита</div>'
    +rows.map(x=>'<div class="coding-row"><span>'+esc(DX_ROLES[x.role]+" · "+dxDisplay(x))+'</span>'
      +'<button type="button" class="tbtn" data-act="visitDx" data-edit="'+escAttr(x.id)+'">Изменить</button></div>').join("")
    +'<div class="coding-actions"><button type="button" class="tbtn" data-act="visitDx">'+(rows.length?"Добавить запись":"Указать диагноз или причину визита")+'</button>'
    +selected.map(id=>'<button type="button" class="tbtn" data-act="visitDx" data-chip="'+id+'">Оформить · '+esc(EX_CHIP[id].t.replace(/^\S+\s/,""))+'</button>').join("")
    +'</div></div>';
}
function exRec(c,ex){
  const l=exOrdered(ex,"rec").map(x=>gx(x.t,c)).concat(ex.cus.rec);
  if(ex.next.on&&ex.next.date)l.push("Контрольный осмотр. Явиться "+fmtDMY(exD(ex.next.date))+(ex.next.time?" в "+ex.next.time:"")+".");
  return l;
}
function exConcl(c,ex){
  const ch=exOrdered(ex,"concl");
  let s=ch.filter(x=>!x.p&&x.id!=="n_noanswer").map(x=>gx(x.t,c)).concat(ex.cus.concl).join(", ");
  if(s)s+=".";
  const ph=ch.filter(x=>x.p).map(x=>gx(x.t,c));
  if(ex.sel.concl.includes("n_noanswer"))s+=(s?" ":"")+"Дозвониться по телефону не удалось.";
  else if(ph.length)s+=(s?" ":"")+"При связи по телефону: "+ph.join(", ")+".";
  return s||BLANK;
}
function historyEntries(c){
  return [
    ["Хронические заболевания",c.chronic],["Наследственность",c.heredity],
    ["Перенесенные заболевания",c.past],["Аллергологический анамнез",c.allergy],
    ["Вредные привычки",c.habits],["Постоянная терапия",c.therapy]
  ].filter(([,v])=>v!==BLANK).map(([label,value])=>label+": "+value);
}
/* анамнез жизни одним абзацем – как в осмотрах отделения */
function lifeCompact(c){
  if(c.anamnesis)return oneLine(c.anamnesis.replace(/^\s*анамнез жизни\s*[:.\-–]?\s*/i,''));
  return historyEntries(c).map(text=>text.replace(/[.!?]$/,"")+".").join(" ")||BLANK;
}
/* ---------- документ осмотра (формат осмотров отделения) ---------- */
function buildExamDoc(c,ops,ex,i,prev){
  const D=exD(ex.date)||new Date(), who=c.doctors[0], admin=administrativeVisit(ex);
  let h=docHeader(c,D,who);
  if(admin){
    h+=PC('<b>ЗАПИСЬ О ЯВКЕ</b>')+PC(esc(EX_VISIT_NAMES[ex.type]))+PB();
    h+=BL('Назначенное время:',esc(fmtDate(D)+' '+(ex.time?hmToText(ex.time):BLANK)));
    h+=BL('Обстоятельства:',esc(exConcl(c,ex)));
    h+=signBlock(c,false,who);
    return docShell(EX_VISIT_NAMES[ex.type]+" "+fmtShort(D),h,"followup:"+ex.id);
  }
  h+=PC('<b>ОСМОТР</b>')+PC('лечащим врачом в отделении')+PC('<b>'+fmtDate(D)+' время: '+hmToText(ex.time||"10:00")+'</b>')+PB();
  h+=BL('Жалобы:',esc(exComplaints(c,ex)));
  const rows=visitRows(ex);
  const history=rows.filter(x=>["reason","status","history","cause"].includes(x.role));
  const examHistory=[exMorbi(c,ops,ex,prev),...history.map(dxDisplay)].filter(x=>x&&x!==BLANK);
  h+=BL('Анамнез заболевания:',esc(examHistory.join(" ")||BLANK));
  h+=BL('Анамнез жизни:',esc(c.txt.exLife||lifeCompact(c)));
  h+=PB()+P('<b>ФИЗИКАЛЬНОЕ ИССЛЕДОВАНИЕ:</b>');
  h+=P(esc(vitalSummary(ex.vit)));
  h+=PB()+BL('ЛОКАЛЬНЫЙ СТАТУС:',esc(exLocal(c,ex)));
  const done=exOrdered(ex,"done").map(x=>x.t).concat(ex.cus.done);
  const services=[...visitServices(ex).values()].filter(x=>x.status==="done");
  done.push(...services.map(x=>[x.title,x.classification?x.code:""].filter(Boolean).join(" · ")));
  if(done.length)h+=BL('Выполнено:',esc(uniq(done).join(", ")+"."));
  h+=PB()+BL('Основной диагноз:',esc(diagnosisText(rows.filter(x=>x.role==="primary"))))
    +BL('Осложнения основного:',esc(diagnosisText(rows.filter(x=>x.role==="complication"),"","–")))
    +BL('Сопутствующий диагноз:',esc(diagnosisText(rows.filter(x=>x.role==="concom"),c.concom,"–")))
    +BL('Обоснование предварительного диагноза (диагноза при поступлении):',BLANK);
  if(ex.type==="refusal")h+=BL('Обстоятельства отказа:',esc(exConcl(c,ex)));
  h+=PB();
  const r=exRec(c,ex);
  h+=P('<b>Рекомендовано:</b>')+(r.length?r.map(t=>P('- '+medicationHtml(t))).join(""):P(BLANK));
  h+=signBlock(c,false,who);
  return docShell("Осмотр "+fmtShort(D),h,"followup:"+ex.id);
}
function examMissing(c){
  const m=[], add=(t,f)=>m.push({t,f});
  if(!c.fio)add("ФИО пациента","fio");
  if(!c.card)add("номер карты","card");
  if(!c.dob)add("дата рождения","dob");
  if(c.doctor===BLANK)add("врач","doctorSel");
  const clinical=exams.some(ex=>!administrativeVisit(ex));
  if(clinical&&!c.sel.length&&!c.custom)add("операция","opFilter");
  if(clinical&&!$("exOpDate").value)add("дата операции","exOpDate");
  if(clinical&&autoTextChanged("exLife"))add("ручная правка анамнеза","exLife");
  const opDate=$("exOpDate").value;
  exams.forEach((ex,i)=>{
    const suffix=" · запись "+(i+1), field="exList";
    if(!ex.date||!ex.time)add("дата и время"+suffix,field);
    if(i>0&&ex.date+"T"+ex.time<exams[i-1].date+"T"+exams[i-1].time)add("нарушен порядок осмотров"+suffix,field);
    if(administrativeVisit(ex))return;
    if(ex.date&&opDate&&ex.date<opDate)add("осмотр раньше операции"+suffix,field);
    if(ex.next.on&&(!ex.next.date||!ex.next.time))add("дата и время явки"+suffix,field);
    if(ex.next.on&&ex.next.date+"T"+ex.next.time<=ex.date+"T"+ex.time)add("явка должна быть после осмотра"+suffix,field);
    if(!Object.values(ex.vit).every(Boolean))add("показатели"+suffix,field);
    if(!ex.sel.compl.length&&!ex.cus.compl.length)add("жалобы"+suffix,field);
    if(!ex.sel.local.length&&!ex.cus.local.length)add("локальный статус"+suffix,field);
    const diagnosis=visitMain(ex);
    if(!diagnosis)add("диагноз или причина визита"+suffix,field);
    if(ex.type==="complication"&&diagnosis&&!diagnosis.linkEvidence&&
      !visitRows(ex).some(x=>x.role==="complication"&&x.linkEvidence))add("связь осложнения с операцией"+suffix,field);
  });
  return m;
}
/* ---------- карточки осмотров в панели ---------- */
function chipBtn(ex,f,ch,ctx){
  const on=ex.sel[f].includes(ch.id), hot=exScore(ch,ctx)===3;
  const label=ch.f==="rec"&&ch.t.length>85?ch.t.split(/\.\s/,1)[0]:ch.f==="dx"?ch.t.replace(/^[A-Z]\d{2}(?:\.[A-Z0-9]+)?\s+/,""):ch.t;
  return '<button type="button" class="qchip xchip'+(on?' on':'')+(hot?' hot':'')+'" data-f="'+f+'" data-id="'+ch.id+'" title="'+escAttr(ch.t)+'">'+esc(label.replace(/\{([^|{}]*)\|([^|{}]*)\}/g,"$1"))+'</button>';
}
function fieldHtml(ex,f,ctx,extra){
  const all=EX_CHIPS.filter(c=>c.f===f), top=all.filter(c=>exScore(c,ctx)>0), rest=all.filter(c=>exScore(c,ctx)===0);
  const shownRest=ex.more[f]?rest:rest.filter(c=>ex.sel[f].includes(c.id));
  let h='<div class="exf" data-f="'+f+'"><div class="exl">'+EX_LABEL[f]+(extra||"")+'</div><div class="quick">'
    +top.concat(shownRest).map(ch=>chipBtn(ex,f,ch,ctx)).join("")
    +ex.cus[f].map((t,k)=>'<span class="qchip xchip on cus">'+esc(t)+'<button type="button" data-act="cusdel" data-f="'+f+'" data-k="'+k+'" title="Убрать">×</button></span>').join("")
    +(rest.length?'<button type="button" class="qchip more" data-act="more" data-f="'+f+'">'+(ex.more[f]?'скрыть другие зоны':'ещё '+rest.length)+'</button>':'')
    +'</div>';
  if(f!=="dx")h+='<input type="text" class="excus" data-cus="'+f+'" placeholder="своя строка – Enter" autocomplete="off">';
  return h+'</div>';
}
function renderExams(){
  const {c,ops}=prepare(), ctx=exCtx(ops), od=exD($("exOpDate").value);
  $("exList").innerHTML=exams.map((ex,i)=>{
    exFixZone(ex,ctx);
    const D=exD(ex.date), admin=administrativeVisit(ex);
    const day=od&&D?Math.round((D-od)/864e5):null;
    const head='<div class="exhead"><button type="button" class="exttl" data-act="open"><span class="exn">'+(i+1)+'</span>'
      +(D?fmtDMY(D):"без даты")+' · '+esc(EX_TYPES.find(t=>t[0]===ex.type)[1])+(day!==null&&day>=0?'<span class="exdays">'+day+'-е сутки</span>':'')+'</button>'
      +(exams.length>1?'<button type="button" class="x" data-act="del" title="Удалить этот осмотр">×</button>':'')+'</div>';
    if(!ex.open)return '<div class="excard closed" data-i="'+i+'">'+head+'</div>';
    let b='<div class="seg extype">'+EX_TYPES.map(([k,l])=>'<button type="button" data-act="type" data-t="'+k+'" class="'+(ex.type===k?'on':'')+'" title="Изменить тип осмотра">'+l+'</button>').join("")+'</div>';
    b+='<div class="row2 exdt"><div class="fld"><label>Дата осмотра</label><input type="date" data-k="date" value="'+ex.date+'"></div>'
      +'<div class="fld"><label>Время</label><input type="time" data-k="time" value="'+ex.time+'"></div></div>';
    if(!admin){
      const zs=ctx.zones.length?ctx.zones:Object.keys(EX_AREAS);
      if(zs.length>1)b+='<div class="exsel"><span class="exsl">Зона</span>'+zs.map(z=>'<button type="button" class="qchip'+(ex.zone===z?' on':'')+'" data-act="zone" data-z="'+z+'">'+EX_ZONE_LABEL[z]+'</button>').join("")+'</div>';
      const A=EX_AREAS[ex.zone]||[], a=A.find(x=>x.id===ex.area);
      if(A.length)b+='<div class="exsel"><span class="exsl">Область</span>'+A.map(x=>'<button type="button" class="qchip'+(ex.area===x.id?' on':'')+'" data-act="area" data-a="'+x.id+'">'+x.label+'</button>').join("")+'</div>';
      if(a&&a.r)b+='<div class="exsel"><span class="exsl">Сторона</span>'+[["both","с обеих сторон"],["r","справа"],["l","слева"]].map(([s,l])=>'<button type="button" class="qchip'+(ex.side===s?' on':'')+'" data-act="side" data-s="'+s+'">'+l+'</button>').join("")+'</div>';
      b+=fieldHtml(ex,"compl",ctx);
    }
    if(!admin)b+=fieldHtml(ex,"morbi",ctx,i>0?'<label class="exprev"><input type="checkbox" data-act="prev"'+(ex.prevLine?' checked':'')+'> + строка о предыдущем осмотре</label>':'');
    if(!admin){
      b+=visitCodingHtml(ex);
      b+='<div class="exf"><div class="exl">Показатели</div><div class="row3 exvit">'
        +'<div class="fld"><label>t, °C</label><input type="text" data-v="T" value="'+escAttr(ex.vit.T)+'"></div>'
        +'<div class="fld"><label>ЧСС</label><input type="text" data-v="HR" value="'+escAttr(ex.vit.HR)+'"></div>'
        +'<div class="fld"><label>АД</label><input type="text" data-v="BP" value="'+escAttr(ex.vit.BP)+'"></div></div></div>';
      b+=fieldHtml(ex,"local",ctx)+fieldHtml(ex,"dx",ctx)+exSuggestions(ex)+fieldHtml(ex,"done",ctx)+visitServiceHtml(ex)+fieldHtml(ex,"rec",ctx);
      b+='<div class="exnext"><label class="optchk"><input type="checkbox" data-act="next"'+(ex.next.on?' checked':'')+'> Обязательная явка</label>'
        +'<input type="date" data-k="ndate" value="'+(ex.next.date||"")+'"><input type="time" data-k="ntime" value="'+(ex.next.time||"")+'"></div>';
    }else{
      b+=fieldHtml(ex,"concl",ctx);
    }
    if(ex.type==="refusal")b+=fieldHtml(ex,"concl",ctx);
    return '<div class="excard" data-i="'+i+'">'+head+'<div class="exbody">'+b+'</div></div>';
  }).join("");
}
const exAt=el=>{const card=el.closest(".excard");return card?exams[+card.dataset.i]:null;};
$("exList").addEventListener("click",e=>{
  const t=e.target, ex=exAt(t); if(!ex)return;
  const chip=t.closest("button[data-id]");
  if(chip){exPick(ex,chip.dataset.f,chip.dataset.id);renderExams();schedule();return;}
  const b=t.closest("[data-act]"); if(!b)return;
  const act=b.dataset.act;
  if(act==="visitService"){
    const {c,ops}=prepare(), entry=visitServices(ex).get(b.dataset.edit);
    openService(c,ops,{visit:ex,status:"done",...entry});
    return;
  }
  if(act==="visitDx"){
    const {ops}=prepare();
    visitDiagnosisEditor(ops,ex,b.dataset.chip,visitRecords(ex).get(b.dataset.edit));
    return;
  }
  if(act==="open"){ex.open=!ex.open;}
  else if(act==="del"){if(!confirm("Удалить этот осмотр?"))return;exams.splice(exams.indexOf(ex),1);}
  else if(act==="type"){applyPreset(ex,b.dataset.t);}
  else if(act==="applySuggestion"){
    const ch=EX_CHIP[b.dataset.dx];
    Object.entries(ch.link||{}).filter(([f])=>f!=="done").forEach(([f,ids])=>ids.forEach(id=>{
      if(!ex.sel[f].includes(id))exPick(ex,f,id);
    }));
    if(ch.next&&!ex.next.on)ex.next={on:true,date:isoDate(addDays(exD(ex.date)||new Date(),ch.next)),time:ex.next.time};
    ex.applied.add(ch.id);
  }
  else if(act==="zone"){ex.zone=b.dataset.z;ex.area="";ex.side="both";}
  else if(act==="area"){ex.area=b.dataset.a;}
  else if(act==="side"){ex.side=b.dataset.s;}
  else if(act==="more"){ex.more[b.dataset.f]=!ex.more[b.dataset.f];}
  else if(act==="cusdel"){ex.cus[b.dataset.f].splice(+b.dataset.k,1);}
  else if(act==="next"||act==="prev")return;   /* галочки – в change */
  else return;
  renderExams();schedule();
});
$("exList").addEventListener("change",e=>{
  const t=e.target, ex=exAt(t); if(!ex)return;
  if(t.dataset.act==="next"){ex.next.on=t.checked;if(t.checked&&!ex.next.date)ex.next.date=isoDate(addDays(exD(ex.date)||new Date(),3));renderExams();}
  else if(t.dataset.act==="prev"){ex.prevLine=t.checked;}
  else if(t.dataset.k==="date"||t.dataset.k==="time"){ex[t.dataset.k]=t.value;renderExams();}
  else if(t.dataset.k==="ndate"||t.dataset.k==="ntime")renderExams();
  schedule();
});
$("exList").addEventListener("input",e=>{
  const t=e.target, ex=exAt(t); if(!ex)return;
  if(t.dataset.v){ex.vit[t.dataset.v]=t.value.trim();schedule();}
  else if(t.dataset.k==="ndate"){ex.next.date=t.value;ex.next.on=!!t.value;schedule();}
  else if(t.dataset.k==="ntime"){ex.next.time=t.value;schedule();}
});
$("exList").addEventListener("keydown",e=>{
  const t=e.target; if(!t.dataset.cus||e.key!=="Enter")return;
  e.preventDefault();
  const ex=exAt(t), v=t.value.trim(); if(!ex||!v)return;
  const f=t.dataset.cus; ex.cus[f].push(v); renderExams(); schedule();
  const card=$("exList").querySelector('.excard[data-i="'+exams.indexOf(ex)+'"] input[data-cus="'+f+'"]'); if(card)card.focus();
});
/* Новый визит наследует историю операции и назначенную явку. */
$("exAdd").addEventListener("click",()=>{
  const prev=exams.at(-1), ex=newExam();
  if(prev){
    if(prev.next.on&&prev.next.date)ex.date=prev.next.date;
    ex.time=prev.next.on&&prev.next.time?prev.next.time:ex.time;
    ex.zone=prev.zone; ex.area=prev.area; ex.side=prev.side;
  }
  exams.forEach(x=>x.open=false);
  exams.push(ex);
  renderExams();
  schedule();
  $("exList").lastElementChild?.scrollIntoView({block:"nearest"});
});
$("exOpDate").addEventListener("change",()=>{renderExams();schedule();});
/* ---------- переключатель «История болезни | Осмотр» ---------- */
function setMode(m){
  if(m===mode)return;
  mode=m;
  document.body.classList.toggle("mode-exam",m==="exam");
  $("docxBtn").querySelector(".lbl-t").textContent=m==="exam"?"Скачать DOCX":"Скачать комплект DOCX";
  if(m==="exam")$("secOps").before($("secPatient"));
  else $("secPatient").before($("secOps"));
  document.querySelectorAll("#modeSeg button").forEach(b=>b.classList.toggle("on",b.dataset.m===m));
  $("secTeam").querySelector(".sec-title").textContent=m==="exam"?"Врач":"Бригада";
  if(m==="exam"){
    if(!exams.length)exams=[newExam()];
    if(!$("exOpDate").value&&$("dop").value&&$("dop").value!==localISO(new Date()))$("exOpDate").value=$("dop").value;
    $("secExam").open=true; renderExams();
  }
  generate();
}
$("modeSeg").addEventListener("click",e=>{const b=e.target.closest("button[data-m]");if(b)setMode(b.dataset.m);});

/* стартовые значения */
$("dop").value=localISO(new Date());
updatePanels();renderOpts();renderOps2();
generate();
