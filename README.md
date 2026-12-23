# Skillwill College card scanner

**Live: <https://skillwill-card-scanner.vercel.app>**

Scan the front and back of a student card, check four fields (name, program and both numbers), save one row to a private Google Sheet.
Reading happens on this computer. No photo is stored or uploaded.

The interface is in Georgian. Button names are quoted below as they appear on screen.

## Run it

Needs Node 22.12 or newer and Google Chrome or Microsoft Edge.

First time only:

```powershell
npm ci
```

Station use (builds, then serves on the address Google sign-in is set up for):

```powershell
npm run station
```

`npm run station` and `npm run dev` both use port 5173, so run one at a time.

Open <http://localhost:5173>. Without Google settings the app is in **mock mode**: a yellow banner
says so and nothing is written to any sheet. You can use the real camera in mock mode.

To try it without a camera or real cards, run `npm run dev` and open <http://localhost:5173/?sim=1>.
The dark bar at the top puts fictional cards in front of a simulated camera: „წინა“ (front),
„უკანა“ (back), „აღება“ (take away), „შემდეგი“ (next student).

## Connect the camera

1. **Pick one connection.**
   - *USB webcam mode:* switch the camera to webcam/UVC mode (or install the maker's webcam
     driver) and connect it by USB.
   - *HDMI:* connect the camera to a USB HDMI-capture device. Turn on "clean HDMI" in the camera
     menu so no icons, boxes or battery marks appear in the picture.
2. **Power it from the mains** and turn off auto power-off.
3. **Allow Windows access:** Settings → Privacy & security → Camera → allow desktop apps.
4. **Close other programs that use it** (Teams, Zoom, the maker's preview tool).
5. In the app press „კამერის ჩართვა“ and allow the browser prompt.
6. **Choose the right input** in „კამერის არჩევა“. If you are not sure which one it is, unplug the
   camera, press „სიის განახლება“ and see which name disappears.
7. **Check the size** shown under the picture. It should be 1920×1080 or more.
8. **Mount it** straight above the card, on a plain matte surface, pale or dark. If the picture is sideways, press „↻ 90°“.
9. **Light it** with two lamps at about 45° from either side, so there is no reflection on the card.
10. **Fix the focus** at the card's height (manual or locked), and lock exposure if the camera allows.
11. **Calibrate (usually not needed):** the app finds the card anywhere in the picture. The on-screen
    frame is only the fallback when it cannot. If needed, press „ჩარჩოს მორგება“, drag the frame and
    the yellow boxes, then „მზადაა“. Arrow keys move a selected box; Shift + arrows resize it.
12. **Set the sharpness limit:** with a card in sharp focus, open calibration and press
    „სიმკვეთრის ზღვრის აღება“.

Calibration is remembered on this computer. „კალიბრაციის წაშლა“ clears it.

## Daily use

1. Put the front anywhere in the picture, roughly upright, and hold it still: the app captures it by
   itself. A slight tilt is fine; an upside-down card is refused.
2. Turn the card over, numbers at the bottom, and hold still again.
   If another front appears first (the next student's, even laid straight on top), the record starts
   again with that one. A back carries no name, so **show each student's front before their back**:
   a different student's back shown straight away cannot be detected.
3. Check name, program and both numbers. Fields marked „შეამოწმეთ“ need a look at the card.
   Both numbers are always saved: „მარცხენა ნომერი“ and „მარჯვენა კოდი“. Type a missing one from the card.
4. Press „შენახვა“ (Enter while the button is selected), or let it save itself (below).

**Automatic saving** („ავტომატური შენახვა“, on by default). When both numbers agree
(`left = first × 65536 + second`), the record is saved without a click, but only if the name and
program are filled and **not marked** „შეამოწმეთ“, and you are signed in. Otherwise it waits for you:
numbers that disagree are never saved by themselves, and stay that way until you fix them. Fixing a
number so that they agree saves it, about a second after you stop typing. Untick the box to always
press „შენახვა“ yourself. Nothing is saved by itself while the
name or program field is selected. Pressing „შენახვა“ still works when the numbers disagree; check the card first.

„ძალიან ბნელია“ means the picture is dim: it is still read, but add light or raise the camera's
exposure until the message goes away.

Untick „ავტომატური გადაღება“ to capture by hand with the button, or Space while the picture is selected.
„ხელახლა: წინა / უკანა“ retakes one side and keeps the other. „თავიდან დაწყება“ clears both.
„ხელით შეყვანა“ works even with no camera.

## Program list

[public/programs.txt](public/programs.txt) holds the college's programs, one per line, spelled
exactly as they should be saved. A reading close to one of them is filled in with that spelling; if
letters had to be corrected the field is marked. Anything else is shown as read and marked. Add a new
program there, then run `npm run station` again.

## What is marked „შეამოწმეთ“

Look at the card for any marked field. The app marks a field when the reading is doubtful, when a
letter is easy to confuse (კ/პ, ჭ/ყ, ე/უ), when a program was corrected or is not on the list, and
when the two numbers on the back do not describe the same card. A digit is never calculated or
guessed.

## Station test (do this before relying on it)

Fictional test cards say nothing about your camera. Measure with real cards:

1. Calibrate, then open „სადგურის ტესტი“ and press „თავიდან დათვლა“.
2. Scan at least 50 real cards. **Correct every wrong field before saving**: the app compares what it
   read with what you saved.
3. Open „სადგურის ტესტი“ and note the totals. Only counts are kept, never names or numbers.

| Measure | Target | Result |
|---|---|---|
| Name exactly right | at least 95% | |
| Program exactly right | at least 98% | |
| Code exactly right | at least 99% | |
| Average time per card | under 10 s | |
| Retakes per 100 cards | (record) | |

A small sample cannot prove 99%. About **300 cards with no code error** are needed to say "99% or
better" with 95% confidence. Always look at the code before saving.

## Privacy

- Pictures, readings and typed text stay in memory and are dropped after saving or cancelling.
- The only thing written to disk is the camera setup (input, resolution, rotation, frames, zoom, focus).
- Only the four fields are sent, only to your own Google script, only when a record is saved (by the
  button, or by automatic saving).
- The camera stops when you turn it off, leave the page or hide the tab.

## Google Sheets and hosting

See [docs/google-setup.md](docs/google-setup.md).

### Vercel

[vercel.json](vercel.json) builds the app and sends the same security headers. The Vercel project
needs `VITE_GOOGLE_CLIENT_ID` and `VITE_APPS_SCRIPT_DEPLOYMENT_ID` as Production environment
variables, and its address must be listed under *Authorised JavaScript origins* for the Google
client, or sign-in is refused. Pushes to `main` deploy by themselves. Without the two variables
(preview deployments, for example) the site runs in mock mode.

## Tests

```powershell
npm run test:all
```

Unit tests cover the logic and the server script (with fake Google services). Browser tests drive
installed Chrome through simulated cameras with real text recognition, and fake Google itself.

## Layout

| Folder | Contents |
|---|---|
| `src/camera`, `src/vision` | camera control, pixel mapping, quality checks, auto capture |
| `src/ocr` | text recognition, dotted-number reader, program list |
| `src/flow`, `src/save`, `src/store` | record, saving, camera setup storage |
| `src/sim` | simulated cameras and fictional cards (not in normal builds) |
| `apps-script` | the Google Apps Script and its manifest |
| `tests` | unit and browser tests |

`public/_headers`, `vercel.json` and `security-headers.json` hold the same security headers; change all
three together.
