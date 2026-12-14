# owlbearchat
a simple chat for owlbear rodeo

## Mobilní chat

Mobilní prohlížeč zobrazí samostatnou stránku s textovým chatem. Pozvánka umožňuje
číst a posílat zprávy pod zvoleným jménem. Zprávy z mobilu se v Owlbearu zobrazí
na mapě na 10 sekund a odesílatel je označený příponou `(mobil)`.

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
   v obou směrech.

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
