import * as ftp from 'basic-ftp';
import fs from 'fs';
import path from 'path';

function readEnv(name, fallback = undefined) {
    const value = process.env[name];
    return value === undefined || value === "" ? fallback : value;
}

function parseBool(value, fallback = false) {
    if (value === undefined) return fallback;
    const normalized = String(value).trim().toLowerCase();
    if (["1", "true", "yes", "y", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "n", "off"].includes(normalized)) return false;
    return fallback;
}

function listLocalFiles(root, base = '', out = []) {
    for (const entry of fs.readdirSync(path.join(root, base), { withFileTypes: true })) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) listLocalFiles(root, rel, out);
        else out.push(rel);
    }
    return out;
}

function listLocalDirs(files) {
    const dirs = new Set();
    for (const file of files) {
        const parts = file.split('/');
        parts.pop();
        for (let i = 1; i <= parts.length; i += 1) {
            dirs.add(parts.slice(0, i).join('/'));
        }
    }
    return [...dirs].sort((a, b) => a.split('/').length - b.split('/').length);
}

async function collectRemoteFiles(client, base, rel = '', out = []) {
    const target = base ? (rel ? `${base}/${rel}` : base) : (rel ? `/${rel}` : '/');
    for (const item of await client.list(target)) {
        const childRel = rel ? `${rel}/${item.name}` : item.name;
        if (item.isDirectory) await collectRemoteFiles(client, base, childRel, out);
        else out.push(childRel);
    }
    return out;
}

async function deploy() {
    const client = new ftp.Client();
    client.ftp.timeout = 120000;

    const localRoot = 'dist';

    try {
        const host = readEnv("FTP_HOST");
        const user = readEnv("FTP_USER");
        const password = readEnv("FTP_PASS");
        const port = Number(readEnv("FTP_PORT", "21"));
        const secure = parseBool(readEnv("FTP_SECURE"), false);
        const rejectUnauthorized = parseBool(readEnv("FTP_REJECT_UNAUTHORIZED"), true);
        const remotePath = readEnv("FTP_PATH", "/");
        const dryRun = parseBool(readEnv("FTP_DRY_RUN"), false);

        if (!host || !user || !password) {
            throw new Error("Missing FTP config. Set FTP_HOST, FTP_USER, and FTP_PASS.");
        }

        if (!fs.existsSync(localRoot)) {
            throw new Error(`Local folder '${localRoot}' not found. Run the build first.`);
        }

        const localFiles = listLocalFiles(localRoot);
        const localDirs = listLocalDirs(localFiles);
        const base = remotePath === '/' ? '' : remotePath.replace(/\/+$/, '');
        const remote = (rel) => (base ? `${base}/${rel}` : `/${rel}`);

        const removedFiles = [];

        await client.access({
            host,
            user,
            password,
            port,
            secure,
            secureOptions: { rejectUnauthorized }
        });

        console.log("Connected to FTP.");

        if (dryRun) {
            const existing = await collectRemoteFiles(client, base);
            const stale = existing.filter((file) => {
                if (localFiles.includes(file)) return false;
                const parent = path.posix.dirname(file);
                return parent === '.' || localDirs.includes(parent);
            });
            console.log(`[dry run] ${localFiles.length} files would be uploaded to '${remotePath}'.`);
            console.log(`[dry run] ${stale.length} stale files inside the build folders would be removed.`);
            stale.forEach((file) => console.log(`  remove ${file}`));
            console.log("[dry run] Files in other folders are never touched.");
            return;
        }

        // Create folders first: uploadFrom() does not create parent folders.
        for (const dir of localDirs) {
            await client.ensureDir(remote(dir));
        }

        // Upload first. If an upload fails, the live site keeps its current files.
        await client.cd(base || '/');
        for (const file of localFiles) {
            await client.uploadFrom(path.join(localRoot, file), file);
        }
        console.log(`Uploaded ${localFiles.length} files.`);

        // Remove only stale files inside folders that belong to the build.
        // Folders that the build does not have (for example an "uploads" folder)
        // and anything inside them are left alone.
        const existing = await collectRemoteFiles(client, base);
        for (const file of existing) {
            if (localFiles.includes(file)) continue;
            const parent = path.posix.dirname(file);
            if (parent !== '.' && !localDirs.includes(parent)) continue;
            await client.remove(remote(file));
            removedFiles.push(file);
        }
        if (removedFiles.length > 0) {
            console.log(`Removed ${removedFiles.length} stale files inside the build.`);
        }

        console.log("Upload complete!");
    } catch (err) {
        console.error("FTP Error:", err);
        process.exitCode = 1;
    } finally {
        client.close();
    }
}

deploy();
