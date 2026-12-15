// Isolated GNOME Shell 50.1 benchmark runner (winclip-bench@local)
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import Meta from 'gi://Meta';
import System from 'system';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const root = GLib.getenv('WINCLIP_BENCH_ROOT');
const mode = GLib.getenv('WINCLIP_BENCH_MODE') || 'empty';
const targetUuid = GLib.getenv('WINCLIP_BENCH_UUID') || '';

const wait = (ms) =>
	new Promise((resolve) =>
		GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
			resolve();
			return GLib.SOURCE_REMOVE;
		}),
	);

async function waitUntil(predicate, timeoutMs = 6000, message = 'Timeout') {
	const deadline = GLib.get_monotonic_time() + timeoutMs * 1000;
	while (GLib.get_monotonic_time() < deadline) {
		const res = predicate();
		if (res) return res;
		await wait(25);
	}
	const finalRes = predicate();
	if (!finalRes) throw new Error(message);
	return finalRes;
}

function readMemoryKb() {
	const [, bytes] = GLib.file_get_contents('/proc/self/smaps_rollup');
	const text = new TextDecoder().decode(bytes);
	const pssMatch = text.match(/^Pss:\s+(\d+)\s+kB/m);
	const rssMatch = text.match(/^Rss:\s+(\d+)\s+kB/m);
	return {
		pssKb: pssMatch ? Number(pssMatch[1]) : 0,
		rssKb: rssMatch ? Number(rssMatch[1]) : 0,
	};
}

function readCpuTicks() {
	const [, bytes] = GLib.file_get_contents('/proc/self/stat');
	const text = new TextDecoder().decode(bytes);
	const rparen = text.lastIndexOf(')');
	const fields = text.slice(rparen + 2).trim().split(/\s+/);
	// After ')', index 0 is state (field 3), so utime is field 14 -> index 11, stime is field 15 -> index 12
	return Number(fields[11]) + Number(fields[12]);
}

function readProcessTreeMemory(targetPid) {
	const procDir = Gio.File.new_for_path('/proc');
	const enumr = procDir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
	const childrenMap = new Map();
	const comms = new Map();
	let info;
	while ((info = enumr.next_file(null)) !== null) {
		const name = info.get_name();
		if (!/^\d+$/.test(name)) continue;
		const pid = Number(name);
		try {
			const [, bytes] = GLib.file_get_contents(`/proc/${pid}/stat`);
			const txt = new TextDecoder().decode(bytes);
			const lp = txt.indexOf('(');
			const rp = txt.lastIndexOf(')');
			const comm = txt.slice(lp + 1, rp);
			const ppid = Number(txt.slice(rp + 2).trim().split(/\s+/)[1]);
			comms.set(pid, comm);
			if (!childrenMap.has(ppid)) childrenMap.set(ppid, []);
			childrenMap.get(ppid).push(pid);
		} catch {
			// Process exited
		}
	}
	enumr.close(null);

	const queue = [targetPid];
	const visited = new Set();
	const procs = [];
	let totalPssKb = 0;
	let totalRssKb = 0;
	while (queue.length > 0) {
		const pid = queue.shift();
		if (visited.has(pid)) continue;
		visited.add(pid);
		for (const child of childrenMap.get(pid) ?? []) queue.push(child);
		try {
			const [, bytes] = GLib.file_get_contents(`/proc/${pid}/smaps_rollup`);
			const text = new TextDecoder().decode(bytes);
			const pss = Number(text.match(/^Pss:\s+(\d+)\s+kB/m)?.[1] ?? 0);
			const rss = Number(text.match(/^Rss:\s+(\d+)\s+kB/m)?.[1] ?? 0);
			totalPssKb += pss;
			totalRssKb += rss;
			procs.push({ pid, comm: comms.get(pid) ?? '', pssKb: pss, rssKb: rss });
		} catch {
			// Process unreadable/exited
		}
	}
	return { totalPssKb, totalRssKb, processCount: procs.length, processes: procs };
}

function quitShell() {
	if (typeof global?.context?.terminate === 'function') {
		global.context.terminate();
	} else {
		Meta.quit?.(0);
	}
}

export default class WinClipBenchRunner extends Extension {
	enable() {
		if (this._started) return;
		this._started = true;
		this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
			this._idleId = 0;
			this.runBench().catch((err) => {
				logError(err, 'WINCLIP-BENCH FAIL');
				GLib.file_set_contents(`${root}/bench-${mode}.json`, JSON.stringify({ mode, error: String(err) }));
				quitShell();
			});
			return GLib.SOURCE_REMOVE;
		});
	}

	disable() {
		if (this._idleId) {
			GLib.source_remove(this._idleId);
			this._idleId = 0;
		}
	}

	async runBench() {
		await waitUntil(() => !Main.layoutManager._startingUp, 6000, 'Startup incomplete');
		Main.overview.hide();
		await waitUntil(() => !Main.overview.visible, 4000, 'Overview did not hide');

		const result = {
			mode,
			uuid: targetUuid || null,
		};

		let ext = null;
		if (mode === 'win11') {
			const launcher = new Gio.SubprocessLauncher({
				flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
			});
			const proc = launcher.spawnv(['/usr/bin/win11-clipboard-history']);
			const pid = Number(proc.get_identifier());
			await wait(4500);
			const tree = readProcessTreeMemory(pid);
			result.idlePssKb = tree.totalPssKb;
			result.idleRssKb = tree.totalRssKb;
			result.processCount = tree.processCount;
			result.processes = tree.processes;
			proc.force_exit();
			GLib.file_set_contents(`${root}/bench-${mode}.json`, JSON.stringify(result, null, 2));
			log(`WINCLIP-BENCH DONE (${mode}): ${JSON.stringify(result)}`);
			quitShell();
			return;
		}
		if (targetUuid) {
			const record = await waitUntil(() => {
				const r = Main.extensionManager.lookup(targetUuid);
				return r?.stateObj?.clipboardDialog ? r : null;
			}, 6000, `Extension ${targetUuid} did not activate`);
			ext = record.stateObj;

			// Dismiss WinClip conflict dialog if shown so idle baseline is clean
			if (ext.shortcutsManager?._conflictDialog) {
				const okBtn = ext.shortcutsManager._conflictDialog.buttonLayout?.get_last_child();
				okBtn?.emit('clicked', 1);
				await waitUntil(() => !ext.shortcutsManager?._conflictDialog && Main.modalCount === 0, 3000);
			}
		}

		// Settle and measure idle PSS / RSS & 2s idle CPU ticks
		await wait(1200);
		System.gc();
		await wait(200);
		const idleMem = readMemoryKb();
		result.idlePssKb = idleMem.pssKb;
		result.idleRssKb = idleMem.rssKb;

		const t0 = readCpuTicks();
		const wall0 = GLib.get_monotonic_time();
		await wait(2000);
		const t1 = readCpuTicks();
		const wall1 = GLib.get_monotonic_time();
		// Assume standard 100 Hz USER_HZ ticks -> ticks * 10ms / wallMs * 100%
		const wallSec = (wall1 - wall0) / 1_000_000;
		result.idleCpuPct = Number((((t1 - t0) / 100 / wallSec) * 100).toFixed(2));

		if (ext) {
			const dialog = ext.clipboardDialog;
			const tracker = ext.entryTracker;

			// Populate 200 text items and measure elapsed ms
			const popStart = GLib.get_monotonic_time();
			for (let i = 0; i < 200; i++) {
				const entry = await tracker.insert('Text', `Benchmark entry item #${i} sample clipboard payload`);
				if (entry) dialog.addEntry(entry);
			}
			const popMs = (GLib.get_monotonic_time() - popStart) / 1000;
			result.populate200Ms = Number(popMs.toFixed(2));

			await wait(300);

			// Measure popup open latency (5 runs)
			const openTimes = [];
			for (let i = 0; i < 5; i++) {
				const s = GLib.get_monotonic_time();
				dialog.open();
				const e = GLib.get_monotonic_time();
				openTimes.push((e - s) / 1000);
				await wait(80);
				dialog.close();
				await wait(80);
			}
			openTimes.sort((a, b) => a - b);
			result.openLatencyMedianMs = Number(openTimes[2].toFixed(2));
			result.openLatencyAvgMs = Number((openTimes.reduce((a, b) => a + b, 0) / openTimes.length).toFixed(2));

			// Measure PSS with popup open
			dialog.open();
			await wait(200);
			result.openPopupPssKb = readMemoryKb().pssKb;

			// Measure 200-item search filter latency
			const searchEntry = dialog._header?.searchEntry;
			if (searchEntry) {
				const s0 = GLib.get_monotonic_time();
				searchEntry.text = 'item #199';
				const s1 = GLib.get_monotonic_time();
				result.search200Ms = Number(((s1 - s0) / 1000).toFixed(2));
				searchEntry.text = '';
			}
			dialog.close();
			await wait(100);

			// Measure WinClip lazy Emoji picker first-open latency if supported
			if (typeof dialog.openTab === 'function') {
				const em0 = GLib.get_monotonic_time();
				dialog.openTab('emoji');
				const em1 = GLib.get_monotonic_time();
				result.emojiFirstOpenMs = Number(((em1 - em0) / 1000).toFixed(2));
				await wait(100);
				dialog.openTab('clipboard');
				dialog.close();
				await wait(100);
			}

			// Measure 1920x1080 PNG insert latency
			const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 1920, 1080);
			pixbuf.fill(0x0078d4ff);
			const [, pngBytes] = pixbuf.save_to_bufferv('png', null, null);
			const imgDir = Gio.File.new_for_path(`${GLib.get_user_data_dir()}/${targetUuid}/images`);
			if (!imgDir.query_exists(null)) imgDir.make_directory_with_parents(null);
			const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, pngBytes);
			const imgFile = imgDir.get_child(`${checksum}.png`);
			const img0 = GLib.get_monotonic_time();
			imgFile.replace_contents(pngBytes, null, false, Gio.FileCreateFlags.NONE, null);
			const imgEntry = await tracker.insert('Image', imgFile.get_uri());
			if (imgEntry) dialog.addEntry(imgEntry);
			const img1 = GLib.get_monotonic_time();
			result.largePng1080pMs = Number(((img1 - img0) / 1000).toFixed(2));

			// Measure PSS before vs after 20 open/close cycles
			System.gc();
			await wait(200);
			const before20Pss = readMemoryKb().pssKb;
			for (let c = 0; c < 20; c++) {
				dialog.open();
				await wait(40);
				dialog.close();
				await wait(40);
			}
			System.gc();
			await wait(300);
			const after20Pss = readMemoryKb().pssKb;
			result.before20CyclesPssKb = before20Pss;
			result.after20CyclesPssKb = after20Pss;
			result.delta20CyclesPssKb = after20Pss - before20Pss;
		}

		GLib.file_set_contents(`${root}/bench-${mode}.json`, JSON.stringify(result, null, 2));
		log(`WINCLIP-BENCH DONE (${mode}): ${JSON.stringify(result)}`);
		quitShell();
	}
}
