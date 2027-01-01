# owlbearchat
a simple chat for owlbear rodeo

## Vydání nové verze

Po každém nahrání do větve `main` workflow **Zveřejnit rozšíření** sestaví a zveřejní
rozšíření na GitHub Pages. Každé vydání má vlastní složku `v/<verze>-<commit>/`, jejíž
soubory se už nemění, takže prohlížeč nemůže smíchat soubory ze dvou verzí. Soubory
se proto v kódu odkazují bez parametru `?v=`. Posledních 20 vydání zůstává dostupných pro
místnosti, které jsou ještě otevřené. Číslo verze se mění jen v `manifest.json`.

Workflow vyžaduje jednorázové nastavení na GitHubu: **Settings → Pages → Source →
GitHub Actions**.

Otevřená místnost nové vydání pozná a požádá o obnovení stránky. Upozornění přijde
nejdříve 11 minut po zveřejnění, protože do té doby si prohlížeč může pamatovat starý
`manifest.json`.

## Iniciativa do GM's Grimoire

Když GM na mapě označí tokeny, které jsou v rozšíření GM's Grimoire, a hodí iniciativu,
každý token dostane vlastní hod d20 s bonusem nastaveným v Grimoáru. Výsledky se zapíšou
do Grimoáru najednou. Pole **Bonus** a **Počet** se v tom případě nepoužijí. Bez označených
tokenů z Grimoáru funguje hod jako obvykle. Z mobilního chatu zápis nefunguje.

## Mobilní chat

Mobilní prohlížeč zobrazí samostatné záložky **Chat**, **Kostky** a **Bestiář**. Chat podporuje
odpovědi, opakování zpráv, barvu, dobu zobrazení a trvale připnuté otázky.
Záložka **Kostky** obsahuje bonusy, výhodu a nevýhodu, iniciativu, presety hodů
a útoků a místní historii. GM v ní může políčkem **Vše** zobrazit i hody
ostatních hráčů, které padly, když měl místnost otevřenou. Zprávy a výsledky hodů se sdílejí s místností
Owlbear Rodeo. Mobilní verze je bez zvuku. Přirozená 1 a 20 se zobrazují jako
animace. Externí hry se na mobilu otevírají odkazem v samostatné záložce.
Odesílatel z telefonu je označený příponou `(mobil)`.

V mobilním **Bestiáři** lze importovat JSON z desktopového Bestiáře i z Almanacu
a používat hody ze statblocku.

Vzhled chatu, barva a doba zobrazení a presety se ukládají v prohlížeči.
Přes nastavení lze stáhnout a načíst zálohu JSON kompatibilní s desktopem.
Příkaz `/s název kouzla` otevře vyhledávání přímo v mobilním chatu. GM vytváří
pozvánky v Owlbearu. Jeho soukromý odkaz do mobilního chatu zpřístupní hromadnou
iniciativu a tlačítko pro skrytí všech zpráv z mapy.

### Nasazení na Render

1. Nahraj změny projektu na GitHub. Ve větvi pro nasazení musí být soubor
   `render.yaml` v kořeni repozitáře.
2. V Render Dashboard vyber **New → Blueprint**, připoj repozitář a vyber
   větev s těmito změnami. Potvrď **Deploy Blueprint**. Konfigurace vytvoří
   bezplatný Web Service ve Frankfurtu, nainstaluje závislosti přes `npm ci`
   a spustí server přes `npm start`. [Návod pro Render Blueprints](https://render.com/docs/infrastructure-as-code#setup)
3. Po prvním nasazení zkopíruj HTTPS adresu ze stránky služby, například
   `https://owlbear-chat-relay.onrender.com`. Otevři ji v prohlížeči a počkej,
   až se zobrazí stránka **Owlbear chat**. Na adrese s příponou `/healthz`
   server vrací `ok`.
4. Zveřejni aktualizované soubory rozšíření na hostingu, ze kterého Owlbear Rodeo
   načítá `manifest.json`. Pokud je to GitHub Pages z tohoto repozitáře, stačí počkat
   na dokončení workflow **Zveřejnit rozšíření**. Potom znovu načti místnost Owlbearu.
5. Jako GM otevři **Screen Chat** a klikni na ikonu telefonu vedle nastavení.
   V plovoucím okně **Mobilní chat** je předvyplněná adresa
   `https://owlbear-chat-relay.onrender.com/`. Pokud nasazuješ vlastní službu,
   zadej její HTTPS adresu. Klikni na **Vytvořit pozvánky** a zkopíruj odkaz ikonou
   vedle pole **Hráč** nebo **GM**. Otevři ho na telefonu a vyzkoušej zprávu
   a hod kostkou v obou směrech. Hráčům pošli hráčský odkaz. Odkaz pro GM
   umožňuje moderovat mapu, proto ho používej jen pro připojení GM.

Bezplatný Render službu po 15 minutách bez příchozího provozu uspí. Před hrou
můžeš službu probudit otevřením její veřejné HTTPS adresy.
[Omezení bezplatného Renderu](https://render.com/docs/free#spinning-down-on-idle)

Pozvánky jsou trvalé pro danou místnost a prohlížeč GM. Přístupový klíč je
uložený v prohlížeči GM. Když GM ve stejném prohlížeči obnoví nebo znovu otevře
místnost, rozšíření automaticky obnoví stejné pozvánky. Stejné odkazy přežijí
i uspání nebo restart Renderu. Mobilní stránka počká na GM a sama se připojí,
jakmile se GM vrátí. Mezitím zůstává dříve načtený chat na mobilu k přečtení.

Spojení udržuje rozšíření na pozadí, takže GM může panel chatu zavřít. Tlačítko
**Zrušit pozvánky** ukončí spojení a odstraní klíč z prohlížeče GM. Nový
prohlížeč nebo smazání uložených dat má za následek vytvoření nových odkazů.
Dříve vydanou krátkodobou pozvánku nahraď po aktualizaci novou. Každý, kdo
dostane hráčský odkaz, může číst a přispívat.

### Místní zkouška

Spusť `npm ci` a `npm start`. Výchozí adresa je `http://localhost:8787`.
Port lze změnit proměnnou `PORT`. Pro propojení s Owlbearem použij tuto adresu
na stejném počítači, pokud prohlížeč spojení povolí.
