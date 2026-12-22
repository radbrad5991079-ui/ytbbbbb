// Chrome (Puppeteer) se image download karo, optional dynamic yellow banner & live 2D tracker lagao,
// aud_haha folder se audio lagao, aur Facebook / YouTube / dono par broadcast karo.
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const puppeteer = require('puppeteer');

const IMAGE_URLS = (process.env.IMAGE_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
const PLATFORM = (process.env.PLATFORM || 'facebook').trim().toLowerCase();
const FB_KEY = (process.env.FACEBOOK_KEY || '').trim();
const YT_KEY = (process.env.YOUTUBE_KEY || '').trim();
const SECONDS_PER_IMAGE = parseInt(process.env.SECONDS_PER_IMAGE, 10) || 5;
const DURATION_HOURS = Math.min(parseFloat(process.env.DURATION_HOURS) || 1, 5.8);
const AUDIO_NUMBER = (process.env.AUDIO_NUMBER || '').trim();

// Live 2D Tracker settings (exact match to 1280x720 screenshot layout)
const TRACKER_URL = (process.env.TRACKER_URL || '').trim();
const TRACKER_X = parseInt(process.env.TRACKER_X, 10) || 0;
const TRACKER_Y = parseInt(process.env.TRACKER_Y, 10) || 180;
const TRACKER_W = parseInt(process.env.TRACKER_W, 10) || 820;
const TRACKER_H = parseInt(process.env.TRACKER_H, 10) || 540;
const TRACKER_REFRESH_MINUTES = parseFloat(process.env.TRACKER_REFRESH_MINUTES) || 0;

// Dynamic top yellow banner text (khali chhorne par banner nahi lagega)
const BANNER_TEXT = (process.env.BANNER_TEXT !== undefined ? process.env.BANNER_TEXT : 'Guys Look Carefully').trim();
const BANNER_H = TRACKER_Y; // 180px

const running = new Map(); // platform name -> ffmpeg process
let finished = false;
let xvfbProc = null;
let trackerBrowser = null;
let refreshTimer = null;

function stop(message) {
    console.error(`[ERROR] ${message}`);
    process.exit(1);
}

// Platform ke hisab se broadcast destinations banata hai
function getTargets() {
    if (!['facebook', 'youtube', 'both'].includes(PLATFORM)) {
        stop(`Platform "${PLATFORM}" ghalat hai. facebook, youtube ya both likhein.`);
    }

    const targets = [];

    if (PLATFORM === 'facebook' || PLATFORM === 'both') {
        if (!FB_KEY) stop('Facebook stream key nahi di.');
        targets.push({ name: 'Facebook', url: `rtmps://live-api-s.facebook.com:443/rtmp/${FB_KEY}` });
    }

    if (PLATFORM === 'youtube' || PLATFORM === 'both') {
        if (!YT_KEY) stop('YouTube stream key nahi di.');
        targets.push({ name: 'YouTube', url: `rtmps://a.rtmps.youtube.com:443/live2/${YT_KEY}` });
    }

    return targets;
}

// aud_haha folder mein number ke hisab se audio file dhoondhta hai (1.mp3, 1.wav, 1.m4a, etc.)
function findAudioFile(num) {
    if (!num || num === '0') return null;

    const folder = path.join(__dirname, 'aud_haha');
    if (!fs.existsSync(folder)) {
        stop('Repo mein "aud_haha" folder nahi mila!');
    }

    const allowedExts = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma'];
    const files = fs.readdirSync(folder);

    const matched = files.find(file => {
        const parsed = path.parse(file);
        return parsed.name === num && allowedExts.includes(parsed.ext.toLowerCase());
    });

    if (!matched) {
        stop(`"aud_haha" folder mein number "${num}" ki koi audio file nahi mili! (Available files: ${files.join(', ') || 'None'})`);
    }

    const fullPath = path.join(folder, matched);
    console.log(`[✔] Audio file mil gayi: aud_haha/${matched}`);
    return fullPath;
}

// Chrome ke zariye har image download aur verify karta hai
async function prepareImages() {
    fs.mkdirSync('frames', { recursive: true });
    for (const file of fs.readdirSync('frames')) fs.unlinkSync(`frames/${file}`);

    console.log('[*] Headless Chrome start ho raha hai...');
    const browser = await puppeteer.launch({
        headless: 'new',
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-blink-features=AutomationControlled'
        ]
    });

    let count = 0;

    try {
        const page = await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

        for (const url of IMAGE_URLS) {
            try {
                console.log(`[*] Chrome mein URL open ho raha hai: ${url}`);
                let source = 'download.tmp';

                if (/^https?:\/\//i.test(url)) {
                    const response = await page.goto(url, {
                        waitUntil: 'networkidle2',
                        timeout: 60000
                    });

                    if (!response || !response.ok()) {
                        throw new Error(`HTTP Status ${response ? response.status() : 'No Response'}`);
                    }

                    const buffer = await response.buffer();
                    if (!buffer || buffer.length < 1024) {
                        throw new Error('Download hui file bohot chhoti ya corrupt hai');
                    }

                    fs.writeFileSync(source, buffer);
                    console.log(`[+] Chrome ne image download kar li (${(buffer.length / 1024).toFixed(1)} KB)`);
                } else {
                    if (!fs.existsSync(url)) throw new Error('File repo mein nahi mili');
                    source = url;
                }

                const frame = `frames/frame_${String(count + 1).padStart(3, '0')}.png`;
                const rightX = TRACKER_X + TRACKER_W; // 820
                const rightW = 1280 - rightX;         // 460
                const rightH = 720 - BANNER_H;        // 540
                const vfFilter = TRACKER_URL
                    ? `scale=${rightW}:${rightH}:force_original_aspect_ratio=decrease,pad=1280:720:${rightX}+(${rightW}-iw)/2:${BANNER_H}+(${rightH}-ih)/2:black,format=rgb24`
                    : 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,format=rgb24';

                execFileSync('ffmpeg', [
                    '-y', '-loglevel', 'error', '-i', source,
                    '-vf', vfFilter,
                    '-frames:v', '1', frame
                ], { stdio: 'inherit' });

                if (!fs.existsSync(frame) || fs.statSync(frame).size === 0) {
                    throw new Error('Image frame render fail ho gaya');
                }

                console.log(`[✔] Image verify aur ready: ${frame}`);
                count++;
            } catch (error) {
                console.error(`[!] Yeh image fail hui: ${url} -> (${error.message})`);
            }
        }
    } finally {
        await browser.close();
        console.log('[*] Chrome band kar diya gaya.');
    }

    return count;
}

// Top par dynamic yellow banner (0..180px) aur centered bold black text lagata hai
function applyBannerText(framePath) {
    if (!BANNER_TEXT) return;

    fs.writeFileSync('banner.txt', BANNER_TEXT, 'utf8');
    const fontSize = Math.max(36, Math.min(106, Math.floor(1200 / (BANNER_TEXT.length * 0.6))));
    const tmpOut = `${framePath}.tmp.png`;

    execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-i', framePath,
        '-vf', `drawbox=x=0:y=0:w=1280:h=${BANNER_H}:color=#FFFF00@1:t=fill,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:textfile=banner.txt:expansion=none:fontcolor=black:fontsize=${fontSize}:x=(w-text_w)/2:y=(${BANNER_H}-text_h)/2`,
        '-frames:v', '1', tmpOut
    ], { stdio: 'inherit' });

    fs.renameSync(tmpOut, framePath);
    console.log(`[✔] Banner text lag gaya (${framePath}): "${BANNER_TEXT}" (size ${fontSize}px)`);
}

// Audio file ki exact duration (seconds) nikalta hai
function getAudioDuration(audioPath) {
    try {
        const out = execFileSync('ffprobe', [
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            audioPath
        ], { encoding: 'utf8' }).trim();
        const sec = parseFloat(out);
        return (!isNaN(sec) && sec > 0) ? sec : null;
    } catch {
        return null;
    }
}

// Images ka loop video banata hai (sirf tab jab TRACKER_URL khali ho)
function makeLoopVideo(count, audioPath) {
    console.log('[*] Video tayyar ho rahi hai...');

    const safeSecPerImg = Math.min(Math.max(SECONDS_PER_IMAGE, 1), 3600);
    const imagesTotalSec = count * safeSecPerImg;

    let targetDuration = imagesTotalSec;
    if (audioPath) {
        const audioDuration = getAudioDuration(audioPath);
        if (audioDuration) {
            console.log(`[+] Audio duration: ${audioDuration.toFixed(2)} seconds`);
            targetDuration = Math.max(imagesTotalSec, audioDuration);
        }
    }

    const videoInputArgs = count === 1
        ? ['-loop', '1', '-i', 'frames/frame_001.png']
        : ['-stream_loop', '-1', '-framerate', `1/${safeSecPerImg}`, '-i', 'frames/frame_%03d.png'];

    const audioInputArgs = audioPath
        ? ['-stream_loop', '-1', '-i', audioPath]
        : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];

    execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        ...videoInputArgs,
        ...audioInputArgs,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-vf', 'fps=30,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
        '-b:v', '2500k', '-minrate', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
        '-x264-params', 'nal-hrd=cbr', '-g', '60',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
        '-t', String(targetDuration), 'loop.mp4'
    ], { stdio: 'inherit' });
}

function cleanupTracker() {
    if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
    }
    if (trackerBrowser) {
        trackerBrowser.close().catch(() => {});
        trackerBrowser = null;
    }
    if (xvfbProc) {
        xvfbProc.kill('SIGTERM');
        xvfbProc = null;
    }
}

function stopStreams() {
    console.log('[+] Time poora ho gaya. Broadcast band.');
    finished = true;
    cleanupTracker();
    if (running.size === 0) process.exit(0);
    for (const ffmpeg of running.values()) ffmpeg.kill('SIGINT');
    setTimeout(() => {
        for (const ffmpeg of running.values()) ffmpeg.kill('SIGKILL');
        process.exit(0);
    }, 10000);
}

// Normal image-loop stream (ek platform band ho to doosra chalta rehta hai)
function startStream(target) {
    if (finished) return;
    console.log(`[*] ${target.name} par broadcast shuru...`);

    const ffmpeg = spawn('ffmpeg', [
        '-loglevel', 'warning',
        '-re', '-stream_loop', '-1', '-i', 'loop.mp4',
        '-c', 'copy',
        '-f', 'flv', target.url
    ], { stdio: 'inherit' });

    running.set(target.name, ffmpeg);

    ffmpeg.on('close', (code) => {
        running.delete(target.name);
        if (finished) {
            if (running.size === 0) process.exit(0);
            return;
        }
        console.log(`[!] ${target.name} stream ruk gayi (code ${code}). 5 second baad dobara...`);
        setTimeout(() => startStream(target), 5000);
    });
}

// Live 2D tracker ko virtual screen (:99) par exact box size (820x540) mein kholta hai
async function startTrackerBrowser(url) {
    console.log(`[*] Virtual display (:99) start ho raha hai (${TRACKER_W}x${TRACKER_H})...`);
    xvfbProc = spawn('Xvfb', [
        ':99', '-screen', '0', `${TRACKER_W}x${TRACKER_H}x24`, '-ac', '-nolisten', 'tcp'
    ], { stdio: 'ignore' });

    await new Promise(r => setTimeout(r, 1500));

    console.log(`[*] Live 2D Tracker open ho raha hai: ${url}`);
    trackerBrowser = await puppeteer.launch({
        headless: false,
        defaultViewport: null,
        env: { ...process.env, DISPLAY: ':99' },
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-blink-features=AutomationControlled',
            '--disable-infobars',
            '--no-first-run',
            '--disable-gpu',
            '--kiosk',
            '--window-position=0,0',
            `--window-size=${TRACKER_W},${TRACKER_H}`
        ]
    });

    const page = (await trackerBrowser.pages())[0] || await trackerBrowser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
    await page.setViewport({ width: TRACKER_W, height: TRACKER_H });

    await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });

    // Scrollbars aur extra margin hatane ke liye
    await page.evaluate(() => {
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        document.body.style.margin = '0';
    }).catch(() => {});

    console.log('[✔] 2D Tracker live capture ke liye ready hai.');

    // Auto-refresh (agar TRACKER_REFRESH_MINUTES > 0 ho)
    if (TRACKER_REFRESH_MINUTES > 0) {
        const intervalMs = Math.max(TRACKER_REFRESH_MINUTES, 0.5) * 60 * 1000;
        console.log(`[*] Auto-refresh ON: Har ${TRACKER_REFRESH_MINUTES} minute baad tracker reload hoga.`);

        refreshTimer = setInterval(async () => {
            if (finished || !trackerBrowser) return;
            try {
                console.log('[*] Tracker auto-refresh ho raha hai...');
                await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
                await page.evaluate(() => {
                    document.documentElement.style.overflow = 'hidden';
                    document.body.style.overflow = 'hidden';
                    document.body.style.margin = '0';
                }).catch(() => {});
                console.log('[✔] Tracker refresh ho gaya.');
            } catch (err) {
                console.error(`[!] Auto-refresh fail hua: ${err.message}`);
            }
        }, intervalMs);
    } else {
        console.log('[*] Auto-refresh OFF.');
    }
}

// Background image + top banner + live 2D tracker + aud_haha audio ko jod kar live stream karta hai
function startTrackerStream(targets, audioPath) {
    if (finished) return;
    console.log(`[*] Live tracker broadcast shuru (${targets.map(t => t.name).join(' + ')})...`);

    const audioInputArgs = audioPath
        ? ['-stream_loop', '-1', '-i', audioPath]
        : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];

    const outputArgs = targets.length === 1
        ? ['-f', 'flv', targets[0].url]
        : [
            '-flags', '+global_header',
            '-f', 'tee',
            targets.map(t => `[f=flv:onfail=ignore]${t.url}`).join('|')
        ];

    const ffmpeg = spawn('ffmpeg', [
        '-loglevel', 'warning',
        '-loop', '1', '-framerate', '30', '-i', 'frames/frame_001.png',
        '-thread_queue_size', '512', '-f', 'x11grab', '-framerate', '30',
        '-video_size', `${TRACKER_W}x${TRACKER_H}`, '-i', ':99.0+0,0',
        ...audioInputArgs,
        '-filter_complex', `[1:v]setpts=PTS-STARTPTS[trk];[0:v][trk]overlay=${TRACKER_X}:${TRACKER_Y}:shortest=0,format=yuv420p[outv]`,
        '-map', '[outv]',
        '-map', '2:a:0',
        '-c:v', 'libx264', '-preset', 'veryfast',
        '-b:v', '2500k', '-minrate', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
        '-x264-params', 'nal-hrd=cbr', '-g', '60',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
        ...outputArgs
    ], { stdio: 'inherit' });

    running.set('tracker', ffmpeg);

    ffmpeg.on('close', (code) => {
        running.delete('tracker');
        if (finished) {
            process.exit(0);
            return;
        }
        console.log(`[!] Tracker stream ruk gayi (code ${code}). 5 second baad dobara...`);
        setTimeout(() => startTrackerStream(targets, audioPath), 5000);
    });
}

async function main() {
    const targets = getTargets();
    if (IMAGE_URLS.length === 0) stop('Image URL nahi diya.');

    // Broadcast shuru karne se pehle audio check kar lein
    const audioPath = findAudioFile(AUDIO_NUMBER);

    const count = await prepareImages();
    if (count === 0) stop('Koi bhi image download nahi hui. Broadcast cancel.');
    console.log(`[+] Total ${count} image(s) verified aur ready.`);

    // Dynamic yellow banner text har downloaded frame par lagayein
    if (BANNER_TEXT) {
        for (let i = 1; i <= count; i++) {
            applyBannerText(`frames/frame_${String(i).padStart(3, '0')}.png`);
        }
    }

    if (TRACKER_URL) {
        await startTrackerBrowser(TRACKER_URL);
        console.log(`[+] Tracker broadcast ${DURATION_HOURS} ghante chalega (${targets.map(t => t.name).join(' + ')}).`);
        startTrackerStream(targets, audioPath);
    } else {
        makeLoopVideo(count, audioPath);
        console.log(`[+] Broadcast ${DURATION_HOURS} ghante chalega (${targets.map(t => t.name).join(' + ')}).`);
        targets.forEach(startStream);
    }

    setTimeout(stopStreams, DURATION_HOURS * 3600 * 1000);
}

main();


















// // Chrome (Puppeteer) se image download karo, optional dynamic yellow banner & live 2D tracker lagao,
// // aud_haha folder se audio lagao, aur Facebook / YouTube / dono par broadcast karo.
// const fs = require('fs');
// const path = require('path');
// const { spawn, execFileSync } = require('child_process');
// const puppeteer = require('puppeteer');

// const IMAGE_URLS = (process.env.IMAGE_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
// const PLATFORM = (process.env.PLATFORM || 'facebook').trim().toLowerCase();
// const FB_KEY = (process.env.FACEBOOK_KEY || '').trim();
// const YT_KEY = (process.env.YOUTUBE_KEY || '').trim();
// const SECONDS_PER_IMAGE = parseInt(process.env.SECONDS_PER_IMAGE, 10) || 5;
// const DURATION_HOURS = Math.min(parseFloat(process.env.DURATION_HOURS) || 1, 5.8);
// const AUDIO_NUMBER = (process.env.AUDIO_NUMBER || '').trim();

// // Live 2D Tracker settings (exact match to 1280x720 screenshot layout)
// const TRACKER_URL = (process.env.TRACKER_URL || '').trim();
// const TRACKER_X = parseInt(process.env.TRACKER_X, 10) || 0;
// const TRACKER_Y = parseInt(process.env.TRACKER_Y, 10) || 180;
// const TRACKER_W = parseInt(process.env.TRACKER_W, 10) || 820;
// const TRACKER_H = parseInt(process.env.TRACKER_H, 10) || 540;

// // Dynamic top yellow banner text (khali chhorne par banner nahi lagega)
// const BANNER_TEXT = (process.env.BANNER_TEXT !== undefined ? process.env.BANNER_TEXT : 'Guys Look Carefully').trim();
// const BANNER_H = TRACKER_Y; // 180px

// const running = new Map(); // platform name -> ffmpeg process
// let finished = false;
// let xvfbProc = null;
// let trackerBrowser = null;

// function stop(message) {
//     console.error(`[ERROR] ${message}`);
//     process.exit(1);
// }

// // Platform ke hisab se broadcast destinations banata hai
// function getTargets() {
//     if (!['facebook', 'youtube', 'both'].includes(PLATFORM)) {
//         stop(`Platform "${PLATFORM}" ghalat hai. facebook, youtube ya both likhein.`);
//     }

//     const targets = [];

//     if (PLATFORM === 'facebook' || PLATFORM === 'both') {
//         if (!FB_KEY) stop('Facebook stream key nahi di.');
//         targets.push({ name: 'Facebook', url: `rtmps://live-api-s.facebook.com:443/rtmp/${FB_KEY}` });
//     }

//     if (PLATFORM === 'youtube' || PLATFORM === 'both') {
//         if (!YT_KEY) stop('YouTube stream key nahi di.');
//         targets.push({ name: 'YouTube', url: `rtmps://a.rtmps.youtube.com:443/live2/${YT_KEY}` });
//     }

//     return targets;
// }

// // aud_haha folder mein number ke hisab se audio file dhoondhta hai (1.mp3, 1.wav, 1.m4a, etc.)
// function findAudioFile(num) {
//     if (!num || num === '0') return null;

//     const folder = path.join(__dirname, 'aud_haha');
//     if (!fs.existsSync(folder)) {
//         stop('Repo mein "aud_haha" folder nahi mila!');
//     }

//     const allowedExts = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma'];
//     const files = fs.readdirSync(folder);

//     const matched = files.find(file => {
//         const parsed = path.parse(file);
//         return parsed.name === num && allowedExts.includes(parsed.ext.toLowerCase());
//     });

//     if (!matched) {
//         stop(`"aud_haha" folder mein number "${num}" ki koi audio file nahi mili! (Available files: ${files.join(', ') || 'None'})`);
//     }

//     const fullPath = path.join(folder, matched);
//     console.log(`[✔] Audio file mil gayi: aud_haha/${matched}`);
//     return fullPath;
// }

// // Chrome ke zariye har image download aur verify karta hai
// async function prepareImages() {
//     fs.mkdirSync('frames', { recursive: true });
//     for (const file of fs.readdirSync('frames')) fs.unlinkSync(`frames/${file}`);

//     console.log('[*] Headless Chrome start ho raha hai...');
//     const browser = await puppeteer.launch({
//         headless: 'new',
//         args: [
//             '--no-sandbox',
//             '--disable-setuid-sandbox',
//             '--disable-dev-shm-usage',
//             '--disable-blink-features=AutomationControlled'
//         ]
//     });

//     let count = 0;

//     try {
//         const page = await browser.newPage();
//         await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

//         for (const url of IMAGE_URLS) {
//             try {
//                 console.log(`[*] Chrome mein URL open ho raha hai: ${url}`);
//                 let source = 'download.tmp';

//                 if (/^https?:\/\//i.test(url)) {
//                     const response = await page.goto(url, {
//                         waitUntil: 'networkidle2',
//                         timeout: 60000
//                     });

//                     if (!response || !response.ok()) {
//                         throw new Error(`HTTP Status ${response ? response.status() : 'No Response'}`);
//                     }

//                     const buffer = await response.buffer();
//                     if (!buffer || buffer.length < 1024) {
//                         throw new Error('Download hui file bohot chhoti ya corrupt hai');
//                     }

//                     fs.writeFileSync(source, buffer);
//                     console.log(`[+] Chrome ne image download kar li (${(buffer.length / 1024).toFixed(1)} KB)`);
//                 } else {
//                     if (!fs.existsSync(url)) throw new Error('File repo mein nahi mili');
//                     source = url;
//                 }

//                 const frame = `frames/frame_${String(count + 1).padStart(3, '0')}.png`;
//                 const rightX = TRACKER_X + TRACKER_W; // 820
//                 const rightW = 1280 - rightX;         // 460
//                 const rightH = 720 - BANNER_H;        // 540
//                 const vfFilter = TRACKER_URL
//                     ? `scale=${rightW}:${rightH}:force_original_aspect_ratio=decrease,pad=1280:720:${rightX}+(${rightW}-iw)/2:${BANNER_H}+(${rightH}-ih)/2:black,format=rgb24`
//                     : 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,format=rgb24';

//                 execFileSync('ffmpeg', [
//                     '-y', '-loglevel', 'error', '-i', source,
//                     '-vf', vfFilter,
//                     '-frames:v', '1', frame
//                 ], { stdio: 'inherit' });

//                 if (!fs.existsSync(frame) || fs.statSync(frame).size === 0) {
//                     throw new Error('Image frame render fail ho gaya');
//                 }

//                 console.log(`[✔] Image verify aur ready: ${frame}`);
//                 count++;
//             } catch (error) {
//                 console.error(`[!] Yeh image fail hui: ${url} -> (${error.message})`);
//             }
//         }
//     } finally {
//         await browser.close();
//         console.log('[*] Chrome band kar diya gaya.');
//     }

//     return count;
// }

// // Top par dynamic yellow banner (0..180px) aur centered bold black text lagata hai
// function applyBannerText(framePath) {
//     if (!BANNER_TEXT) return;

//     fs.writeFileSync('banner.txt', BANNER_TEXT, 'utf8');
//     const fontSize = Math.max(36, Math.min(106, Math.floor(1200 / (BANNER_TEXT.length * 0.6))));
//     const tmpOut = `${framePath}.tmp.png`;

//     execFileSync('ffmpeg', [
//         '-y', '-loglevel', 'error',
//         '-i', framePath,
//         '-vf', `drawbox=x=0:y=0:w=1280:h=${BANNER_H}:color=#FFFF00@1:t=fill,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:textfile=banner.txt:expansion=none:fontcolor=black:fontsize=${fontSize}:x=(w-text_w)/2:y=(${BANNER_H}-text_h)/2`,
//         '-frames:v', '1', tmpOut
//     ], { stdio: 'inherit' });

//     fs.renameSync(tmpOut, framePath);
//     console.log(`[✔] Banner text lag gaya (${framePath}): "${BANNER_TEXT}" (size ${fontSize}px)`);
// }

// // Audio file ki exact duration (seconds) nikalta hai
// function getAudioDuration(audioPath) {
//     try {
//         const out = execFileSync('ffprobe', [
//             '-v', 'error',
//             '-show_entries', 'format=duration',
//             '-of', 'default=noprint_wrappers=1:nokey=1',
//             audioPath
//         ], { encoding: 'utf8' }).trim();
//         const sec = parseFloat(out);
//         return (!isNaN(sec) && sec > 0) ? sec : null;
//     } catch {
//         return null;
//     }
// }

// // Images ka loop video banata hai (sirf tab jab TRACKER_URL khali ho)
// function makeLoopVideo(count, audioPath) {
//     console.log('[*] Video tayyar ho rahi hai...');

//     const safeSecPerImg = Math.min(Math.max(SECONDS_PER_IMAGE, 1), 3600);
//     const imagesTotalSec = count * safeSecPerImg;

//     let targetDuration = imagesTotalSec;
//     if (audioPath) {
//         const audioDuration = getAudioDuration(audioPath);
//         if (audioDuration) {
//             console.log(`[+] Audio duration: ${audioDuration.toFixed(2)} seconds`);
//             targetDuration = Math.max(imagesTotalSec, audioDuration);
//         }
//     }

//     const videoInputArgs = count === 1
//         ? ['-loop', '1', '-i', 'frames/frame_001.png']
//         : ['-stream_loop', '-1', '-framerate', `1/${safeSecPerImg}`, '-i', 'frames/frame_%03d.png'];

//     const audioInputArgs = audioPath
//         ? ['-stream_loop', '-1', '-i', audioPath]
//         : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];

//     execFileSync('ffmpeg', [
//         '-y', '-loglevel', 'error',
//         ...videoInputArgs,
//         ...audioInputArgs,
//         '-map', '0:v:0',
//         '-map', '1:a:0',
//         '-vf', 'fps=30,format=yuv420p',
//         '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
//         '-b:v', '2500k', '-minrate', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
//         '-x264-params', 'nal-hrd=cbr', '-g', '60',
//         '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
//         '-t', String(targetDuration), 'loop.mp4'
//     ], { stdio: 'inherit' });
// }

// function cleanupTracker() {
//     if (trackerBrowser) {
//         trackerBrowser.close().catch(() => {});
//         trackerBrowser = null;
//     }
//     if (xvfbProc) {
//         xvfbProc.kill('SIGTERM');
//         xvfbProc = null;
//     }
// }

// function stopStreams() {
//     console.log('[+] Time poora ho gaya. Broadcast band.');
//     finished = true;
//     cleanupTracker();
//     if (running.size === 0) process.exit(0);
//     for (const ffmpeg of running.values()) ffmpeg.kill('SIGINT');
//     setTimeout(() => {
//         for (const ffmpeg of running.values()) ffmpeg.kill('SIGKILL');
//         process.exit(0);
//     }, 10000);
// }

// // Normal image-loop stream (ek platform band ho to doosra chalta rehta hai)
// function startStream(target) {
//     if (finished) return;
//     console.log(`[*] ${target.name} par broadcast shuru...`);

//     const ffmpeg = spawn('ffmpeg', [
//         '-loglevel', 'warning',
//         '-re', '-stream_loop', '-1', '-i', 'loop.mp4',
//         '-c', 'copy',
//         '-f', 'flv', target.url
//     ], { stdio: 'inherit' });

//     running.set(target.name, ffmpeg);

//     ffmpeg.on('close', (code) => {
//         running.delete(target.name);
//         if (finished) {
//             if (running.size === 0) process.exit(0);
//             return;
//         }
//         console.log(`[!] ${target.name} stream ruk gayi (code ${code}). 5 second baad dobara...`);
//         setTimeout(() => startStream(target), 5000);
//     });
// }

// // Live 2D tracker ko virtual screen (:99) par exact box size (820x540) mein kholta hai
// async function startTrackerBrowser(url) {
//     console.log(`[*] Virtual display (:99) start ho raha hai (${TRACKER_W}x${TRACKER_H})...`);
//     xvfbProc = spawn('Xvfb', [
//         ':99', '-screen', '0', `${TRACKER_W}x${TRACKER_H}x24`, '-ac', '-nolisten', 'tcp'
//     ], { stdio: 'ignore' });

//     await new Promise(r => setTimeout(r, 1500));

//     console.log(`[*] Live 2D Tracker open ho raha hai: ${url}`);
//     trackerBrowser = await puppeteer.launch({
//         headless: false,
//         defaultViewport: null,
//         env: { ...process.env, DISPLAY: ':99' },
//         args: [
//             '--no-sandbox',
//             '--disable-setuid-sandbox',
//             '--disable-dev-shm-usage',
//             '--disable-blink-features=AutomationControlled',
//             '--disable-infobars',
//             '--no-first-run',
//             '--disable-gpu',
//             '--kiosk',
//             '--window-position=0,0',
//             `--window-size=${TRACKER_W},${TRACKER_H}`
//         ]
//     });

//     const page = (await trackerBrowser.pages())[0] || await trackerBrowser.newPage();
//     await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
//     await page.setViewport({ width: TRACKER_W, height: TRACKER_H });

//     await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });

//     // Scrollbars aur extra margin hatane ke liye
//     await page.evaluate(() => {
//         document.documentElement.style.overflow = 'hidden';
//         document.body.style.overflow = 'hidden';
//         document.body.style.margin = '0';
//     }).catch(() => {});

//     console.log('[✔] 2D Tracker live capture ke liye ready hai.');
// }

// // Background image + top banner + live 2D tracker + aud_haha audio ko jod kar live stream karta hai
// function startTrackerStream(targets, audioPath) {
//     if (finished) return;
//     console.log(`[*] Live tracker broadcast shuru (${targets.map(t => t.name).join(' + ')})...`);

//     const audioInputArgs = audioPath
//         ? ['-stream_loop', '-1', '-i', audioPath]
//         : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];

//     const outputArgs = targets.length === 1
//         ? ['-f', 'flv', targets[0].url]
//         : [
//             '-flags', '+global_header',
//             '-f', 'tee',
//             targets.map(t => `[f=flv:onfail=ignore]${t.url}`).join('|')
//         ];

//     const ffmpeg = spawn('ffmpeg', [
//         '-loglevel', 'warning',
//         '-loop', '1', '-framerate', '30', '-i', 'frames/frame_001.png',
//         '-thread_queue_size', '512', '-f', 'x11grab', '-framerate', '30',
//         '-video_size', `${TRACKER_W}x${TRACKER_H}`, '-i', ':99.0+0,0',
//         ...audioInputArgs,
//         '-filter_complex', `[1:v]setpts=PTS-STARTPTS[trk];[0:v][trk]overlay=${TRACKER_X}:${TRACKER_Y}:shortest=0,format=yuv420p[outv]`,
//         '-map', '[outv]',
//         '-map', '2:a:0',
//         '-c:v', 'libx264', '-preset', 'veryfast',
//         '-b:v', '2500k', '-minrate', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
//         '-x264-params', 'nal-hrd=cbr', '-g', '60',
//         '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
//         ...outputArgs
//     ], { stdio: 'inherit' });

//     running.set('tracker', ffmpeg);

//     ffmpeg.on('close', (code) => {
//         running.delete('tracker');
//         if (finished) {
//             process.exit(0);
//             return;
//         }
//         console.log(`[!] Tracker stream ruk gayi (code ${code}). 5 second baad dobara...`);
//         setTimeout(() => startTrackerStream(targets, audioPath), 5000);
//     });
// }

// async function main() {
//     const targets = getTargets();
//     if (IMAGE_URLS.length === 0) stop('Image URL nahi diya.');

//     // Broadcast shuru karne se pehle audio check kar lein
//     const audioPath = findAudioFile(AUDIO_NUMBER);

//     const count = await prepareImages();
//     if (count === 0) stop('Koi bhi image download nahi hui. Broadcast cancel.');
//     console.log(`[+] Total ${count} image(s) verified aur ready.`);

//     // Dynamic yellow banner text har downloaded frame par lagayein
//     if (BANNER_TEXT) {
//         for (let i = 1; i <= count; i++) {
//             applyBannerText(`frames/frame_${String(i).padStart(3, '0')}.png`);
//         }
//     }

//     if (TRACKER_URL) {
//         await startTrackerBrowser(TRACKER_URL);
//         console.log(`[+] Tracker broadcast ${DURATION_HOURS} ghante chalega (${targets.map(t => t.name).join(' + ')}).`);
//         startTrackerStream(targets, audioPath);
//     } else {
//         makeLoopVideo(count, audioPath);
//         console.log(`[+] Broadcast ${DURATION_HOURS} ghante chalega (${targets.map(t => t.name).join(' + ')}).`);
//         targets.forEach(startStream);
//     }

//     setTimeout(stopStreams, DURATION_HOURS * 3600 * 1000);
// }

// main();
