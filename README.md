# owlbearchat
a simple chat for owlbear rodeo

## Mobilní chat

Mobilní prohlížeč zobrazí samostatný panel **Chat** a **Kostky**. Chat podporuje
odpovědi, opakování zpráv, barvu, dobu zobrazení a trvale připnuté otázky.
Záložka **Kostky** obsahuje bonusy, výhodu a nevýhodu, iniciativu, presety hodů
a útoků a místní historii. Zprávy a výsledky hodů se sdílejí s místností
Owlbear Rodeo. Odesílatel z telefonu je označený příponou `(mobil)`.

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
   načítá `manifest.json`. Pokud je to GitHub Pages ze stejné větve, stačí počkat
   na dokončení publikace Pages. Potom znovu načti místnost Owlbearu.
5. Jako GM otevři **Screen Chat → Mobilní chat**. Do pole **Adresa serveru**
   vlož základní HTTPS adresu z Renderu a klikni na **Vytvořit pozvánku**.
   Zkopíruj vygenerovaný odkaz, otevři ho na telefonu a vyzkoušej zprávu
   a hod kostkou v obou směrech. Hráčům pošli hráčský odkaz. Odkaz pro GM
   umožňuje moderovat mapu, proto ho používej jen pro připojení GM.

Bezplatný Render službu po 15 minutách bez příchozího provozu uspí. Před hrou
můžeš službu probudit otevřením její veřejné HTTPS adresy. Pokud se server uspí
nebo restartuje během hry, vytvoř po opětovném spuštění novou pozvánku.
[Omezení bezplatného Renderu](https://render.com/docs/free#spinning-down-on-idle)

Spojení udržuje rozšíření na pozadí, takže GM může panel chatu zavřít. Pozvánka
přestane fungovat po odpojení GM od serveru, případně po kliknutí na **Ukončit
spojení**. Každý, kdo odkaz dostane, může číst a přispívat. Při prvním připojení
mobil uvidí zprávy, které jsou právě aktivní v Owlbearu. Další zprávy zůstávají
ve stránce do jejího zavření nebo obnovení.

### Místní zkouška

Spusť `npm ci` a `npm start`. Výchozí adresa je `http://localhost:8787`.
Port lze změnit proměnnou `PORT`. Pro propojení s Owlbearem použij tuto adresu
na stejném počítači, pokud prohlížeč spojení povolí.
