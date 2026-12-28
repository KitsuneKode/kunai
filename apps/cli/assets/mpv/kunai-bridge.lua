-- Kunai mpv bridge: IPC user-data with the Kunai CLI (persistent session only on Unix).
-- user-data: kunai-skip-to, kunai-skip-auto, kunai-skip-kind, kunai-skip-label, kunai-skip-rev,
--             kunai-skip-prompt-ms (countdown + Bun auto-skip alignment)
-- kunai-request: next | previous | skip | auto-skip | quality | refresh | resume-seek | copy-share
-- kunai-loading: non-empty → full-window "loading episode" overlay (set by Bun or Lua before stop).
-- kunai-resume-at: seconds > 0 → resume vs start-over prompt (kunai-resume-choice: resume|start).
--
-- Script-opts id `kunai-bridge`: margin_bottom, margin_right, chip_width, chip_height, prompt_seconds (Lua-only fallback if prompt-ms unset)

local o = {
	margin_bottom = "118",
	margin_right = "44",
	chip_width = "280",
	chip_height = "58",
	prompt_seconds = "3",
}

do
	local ok, mod = pcall(require, "mp.options")
	if ok and mod and mod.read_options then
		mod.read_options(o, "kunai-bridge")
	end
end

local overlay = mp.create_osd_overlay("ass-events")
overlay.z = 1600

local _snake_path = nil
local _snake_visits = nil

local prompt_redraw_timer = nil
local prompt_deadline_wall = nil
local prompt_is_auto = false
local prompt_label = ""
local prompt_total_sec = 3
-- True when segment is still active but the manual-mode chip has faded out.
-- Hover over the chip area re-arms the chip for another 3 s.
local prompt_hover_armed = false
local prompt_hover_check_timer = nil

-- Text the CLI stored in user-data. `mp.get_property` returns it JSON-encoded,
-- quotes included, so it matches nothing and shows the quotes on screen.
local function user_text(name, default)
	local value = mp.get_property_native(name)
	if type(value) == "string" then
		return value
	end
	return default
end

local function signal(action)
	mp.set_property("user-data/kunai-request", action)
end

mp.observe_property("audio", "number", function(name, value)
	if value then
		mp.set_property("user-data/kunai-track-changed", "audio:" .. value)
	end
end)

mp.observe_property("sub", "number", function(name, value)
	if value then
		mp.set_property("user-data/kunai-track-changed", "sub:" .. value)
	end
end)

local function clamp(v, lo, hi)
	if v < lo then
		return lo
	end
	if v > hi then
		return hi
	end
	return v
end

local function esc_ass(s)
	s = tostring(s or "")
	s = s:gsub("\\", "\\\\")
	s = s:gsub("{", "\\{")
	s = s:gsub("}", "\\}")
	return s
end

-- Full-window loading pane between episodes (survives stop → idle → loadfile gaps).
local loading_overlay = mp.create_osd_overlay("ass-events")
loading_overlay.z = 1700

local kunai_loading_text = ""
local loading_anim_timer = nil
local loading_started_wall = nil

local function stop_loading_animation()
	if loading_anim_timer ~= nil then
		loading_anim_timer:kill()
		loading_anim_timer = nil
	end
	loading_started_wall = nil
end

-- Quiet while things go well; a long wait says so once.
local function loading_hint_for_time(elapsed)
	return elapsed >= 8.0 and "Still working on it" or ""
end

local function sync_kunai_loading_text(raw)
	if type(raw) == "string" then
		kunai_loading_text = raw
	elseif raw ~= nil and raw ~= false then
		kunai_loading_text = tostring(raw)
	else
		kunai_loading_text = ""
	end
end

local function draw_kunai_loading_overlay()
	if kunai_loading_text == "" then
		loading_overlay.data = ""
		loading_overlay:remove()
		stop_loading_animation()
		return
	end

	if not loading_started_wall then
		loading_started_wall = mp.get_time()
	end

	local dim = mp.get_property_native("osd-dimensions", {})
	local w = dim.w or 1280
	local h = dim.h or 720
	local cx = math.floor(w / 2)
	local cy = math.floor(h / 2)
	local elapsed = math.max(0, mp.get_time() - loading_started_wall)

	-- The dots already say it is moving: drop a trailing ellipsis (… or ...).
	local display = kunai_loading_text:gsub("\xe2\x80\xa6$", ""):gsub("%.%.%.$", "")

	local main_fs = clamp(math.floor(h * 0.052), 30, 54)
	local sub_fs = clamp(math.floor(h * 0.022), 13, 20)
	local brand_fs = clamp(math.floor(h * 0.014), 9, 12)

	local hint_line = esc_ass(loading_hint_for_time(elapsed))

	local main_y = math.floor(cy - h * 0.02)
	local hint_y = math.floor(cy + h * 0.09)
	local brand_y = h - clamp(math.floor(h * 0.055), 30, 52)

	loading_overlay.res_x = w
	loading_overlay.res_y = h

	local parts = {}

	-- 5×5 snake dot-matrix loader (mirrors DotmSquare2 React component).
	if not _snake_path then
		_snake_path = {}
		_snake_visits = {}
		for i = 1, 25 do _snake_visits[i] = {} end
		local function sp(r, c)
			local idx = r * 5 + c + 1
			table.insert(_snake_path, idx)
			table.insert(_snake_visits[idx], #_snake_path - 1) -- 0-based step
		end
		for r = 4, 0, -1 do sp(r, 0) end
		sp(0, 1); sp(0, 2)
		for r = 1, 4 do sp(r, 2) end
		sp(4, 1)
		for r = 3, 0, -1 do sp(r, 1) end
		sp(0, 2); sp(0, 3)
		for r = 1, 4 do sp(r, 3) end
		sp(4, 2)
		for r = 3, 0, -1 do sp(r, 2) end
		sp(0, 3); sp(0, 4)
		for r = 1, 4 do sp(r, 4) end
	end

	local snake_tail = {1.0, 0.82, 0.68, 0.54, 0.42, 0.31, 0.22, 0.14}
	local snake_base = 0.08
	local route_len = #_snake_path
	local head = math.floor(elapsed * (route_len / 1.5)) % route_len

	local dot_r = clamp(math.floor(h * 0.008), 4, 8)
	local dot_spacing = dot_r * 3 + 2
	local grid_cx = cx
	local grid_cy = math.floor(cy - h * 0.11)

	local k_bez = math.floor(dot_r * 0.5523 + 0.5)
	local circle_path = string.format(
		"m %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d",
		-dot_r, 0,
		-dot_r, -k_bez, -k_bez, -dot_r, 0, -dot_r,
		k_bez, -dot_r, dot_r, -k_bez, dot_r, 0,
		dot_r, k_bez, k_bez, dot_r, 0, dot_r,
		-k_bez, dot_r, -dot_r, k_bez, -dot_r, 0
	)

	for row = 0, 4 do
		for col = 0, 4 do
			local index = row * 5 + col + 1
			local visits = _snake_visits[index]
			local opacity = snake_base
			for _, step in ipairs(visits) do
				local dist = (head - step + route_len) % route_len
				if dist < #snake_tail then
					local t = snake_tail[dist + 1]
					if t > opacity then opacity = t end
				end
			end

			local alpha_byte = clamp(math.floor((1 - opacity) * 255), 0, 255)
			local alpha_str = string.format("%02X", alpha_byte)

			local dot_x = grid_cx + (col - 2) * dot_spacing
			local dot_y = grid_cy + (row - 2) * dot_spacing

			table.insert(parts, string.format(
				"{\\an5\\pos(%d,%d)\\bord0\\shad0\\blur0\\1c&HFFFFFF&\\1a&H%s&\\p1}%s{\\p0}",
				dot_x, dot_y, alpha_str, circle_path
			))
		end
	end

	-- Main label: stripped loading text (media title, episode, action).
	table.insert(parts, string.format(
		"{\\an5\\bord3\\blur2\\shadow1\\shadowcolor&H55000000&\\fnSans\\b1\\fs%d\\pos(%d,%d)\\c&HFFFFFF&}%s",
		main_fs, cx, main_y, esc_ass(display)
	))

	if hint_line ~= "" then
		table.insert(parts, string.format(
			"{\\an5\\bord0\\blur1\\fnSans\\fs%d\\pos(%d,%d)\\c&HC8C8C8&\\alpha&HA8&}%s",
			sub_fs, cx, hint_y, hint_line
		))
	end

	-- Subtle brand watermark anchored near the bottom edge.
	table.insert(parts, string.format(
		"{\\an5\\bord0\\blur2\\fnSans\\fs%d\\pos(%d,%d)\\c&HFFFFFF&\\alpha&HC8&}K U N A I",
		brand_fs, cx, brand_y
	))

	loading_overlay.data = table.concat(parts, "\n")
	loading_overlay:update()
end

local function ensure_loading_animation()
	if kunai_loading_text == "" then
		stop_loading_animation()
		return
	end
	if loading_anim_timer ~= nil then
		return
	end
	loading_anim_timer = mp.add_periodic_timer(0.08, function()
		if kunai_loading_text == "" then
			stop_loading_animation()
			return
		end
		draw_kunai_loading_overlay()
	end)
end

mp.observe_property("user-data/kunai-loading", "native", function(_, val)
	sync_kunai_loading_text(val)
	draw_kunai_loading_overlay()
	ensure_loading_animation()
end)

mp.observe_property("osd-dimensions", "native", function()
	if kunai_loading_text ~= "" then
		draw_kunai_loading_overlay()
	end
end)

-- Re-assert the loading pane across the stop → idle → loadfile gap. mpv tears the
-- video output down on `stop`, which can drop every OSD overlay for the frames
-- until the next file establishes a window. Without this, the loading pane blanks
-- to black between episodes (manual `n` and auto-next alike) even though the
-- loading text is still set — the cause of the "delay before the loading screen"
-- on next/auto-next. Mirrors the osd-dimensions re-draw above.
mp.observe_property("idle-active", "bool", function(_, active)
	if active and kunai_loading_text ~= "" then
		draw_kunai_loading_overlay()
		ensure_loading_animation()
	end
end)

pcall(function()
	sync_kunai_loading_text(mp.get_property_native("user-data/kunai-loading"))
	draw_kunai_loading_overlay()
	ensure_loading_animation()
end)

-- Seed the loading overlay immediately at launch so the window never shows
-- as a raw black frame. Bun clears kunai-loading once file-loaded fires.
-- Only activates when nothing else has already set the loading text.
pcall(function()
	if kunai_loading_text == "" then
		local mt = mp.get_property("media-title", "")
		if mt == "" or mt == "-" then
			mt = "Opening the stream"
		end
		mp.set_property("user-data/kunai-loading", mt)
	end
end)

-- "orig" is Kunai's preference, not a language tag in the media. Select an
-- explicitly marked original before mpv chooses a default dub. Keep manual
-- track IDs, disabled audio and the next file's selection untouched.
mp.add_hook("on_preloaded", 50, function()
	if mp.get_property("options/alang") ~= "orig" or mp.get_property("options/aid") ~= "auto" then
		return
	end
	for _, track in ipairs(mp.get_property_native("track-list", {})) do
		if track.type == "audio" and track.original and not track.external and not track.commentary then
			mp.set_property("file-local-options/aid", tostring(track.id))
			return
		end
	end
end)

-- The argv URL can fail before Bun connects. Keep just that first open
-- result for the IPC bootstrap. Normal playback and replacements use events.
mp.set_property_native("user-data/kunai-open-error", "")
local function initial_open(event)
	mp.unregister_event(initial_open)
	if event.event == "end-file" and event.reason == "error" then
		mp.set_property_native("user-data/kunai-open-error", event.file_error or "loading failed")
	end
end
mp.register_event("end-file", initial_open)
mp.register_event("file-loaded", initial_open)

mp.register_event("file-loaded", function()
	mp.set_property("user-data/kunai-loading", "")
	mp.set_property("user-data/kunai-resume-at", 0)
	mp.set_property("user-data/kunai-resume-choice", "")
end)

-- Resume vs start-over (persistent session; Bun sets kunai-resume-at > 0).
local resume_overlay = mp.create_osd_overlay("ass-events")
resume_overlay.z = 1650

local resume_prompt_timer = nil
local RESUME_SECONDS = 8
local resume_deadline = 0

local function clear_resume_prompt_bindings()
	pcall(function()
		mp.remove_key_binding("kunai-resume-r")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-alt-r")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-o")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-enter")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-esc")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-mbtn-left")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-mbtn-mid")
	end)
	pcall(function()
		mp.remove_key_binding("kunai-resume-mbtn-right")
	end)
end

local function hide_resume_prompt()
	if resume_prompt_timer ~= nil then
		resume_prompt_timer:kill()
		resume_prompt_timer = nil
	end
	clear_resume_prompt_bindings()
	resume_overlay.data = ""
	resume_overlay:remove()
end

local function format_hms(total_sec)
	local s = math.max(0, math.floor(total_sec or 0))
	local h = math.floor(s / 3600)
	local m = math.floor((s % 3600) / 60)
	local r = s % 60
	if h > 0 then
		return string.format("%d:%02d:%02d", h, m, r)
	end
	return string.format("%d:%02d", m, r)
end

local function resume_card_path(w, h, r)
	w = math.max(0, math.floor(w))
	h = math.max(0, math.floor(h))
	r = clamp(math.floor(r), 0, math.floor(math.min(w, h) * 0.5))
	if w <= 0 or h <= 0 then
		return ""
	end
	if r <= 0 then
		return string.format("m 0 0 l %d 0 l %d %d l 0 %d l 0 0", w, w, h, h)
	end

	local c = math.floor(r * 0.55228475 + 0.5)
	return string.format(
		"m %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d",
		r,
		0,
		w - r,
		0,
		w - r + c,
		0,
		w,
		r - c,
		w,
		r,
		w,
		h - r,
		w,
		h - r + c,
		w - r + c,
		h,
		w - r,
		h,
		r,
		h,
		r - c,
		h,
		0,
		h - r + c,
		0,
		h - r,
		0,
		r,
		0,
		r - c,
		r - c,
		0,
		r,
		0
	)
end

-- Where the resume card was last drawn, in OSD pixels, for click hit-testing.
local resume_card_rect = nil

local function draw_resume_prompt(at_sec)
	local dim = mp.get_property_native("osd-dimensions", {})
	local w = dim.w or 1280
	local h = dim.h or 720
	local cx = math.floor(w / 2)
	local cy = math.floor(h / 2)
	local card_w = clamp(math.floor(w * 0.46), 380, 660)
	local card_h = clamp(math.floor(h * 0.2), 132, 210)
	-- Anchored top-right so the resume prompt never sits over subtitles or the
	-- central frame. Re-centering cx on the card makes every \pos text line below
	-- (they all use cx) follow the card to its new corner automatically.
	local margin_right = tonumber(o.margin_right) or 44
	local card_x = math.floor(w - card_w - margin_right)
	local card_y = 44
	resume_card_rect = { x = card_x, y = card_y, w = card_w, h = card_h }
	cx = card_x + math.floor(card_w / 2)
	local title_fs = clamp(math.floor(h * 0.022), 18, 28)
	local action_fs = clamp(math.floor(h * 0.044), 30, 54)
	local sub_fs = clamp(math.floor(h * 0.023), 15, 22)
	local key_fs = clamp(math.floor(h * 0.026), 18, 28)

	local label = user_text("user-data/kunai-resume-label", "")
	if label == "" then
		label = format_hms(at_sec)
	end
	local title = user_text("user-data/kunai-resume-title", "")

	local line1 = esc_ass(title)
	local line2 = esc_ass("Resume at " .. label)
	local line3 = esc_ass("Resuming in " .. tostring(math.max(0, math.ceil(resume_deadline - mp.get_time()))) .. " s")
	local line4 = esc_ass("Enter  resume now        Esc  start over")

	-- Join with a real newline so each block is a SEPARATE ASS event with its own
	-- \pos/\an. Using "\\N" (an in-event line break) collapses everything into one
	-- event where only the first \pos/\an wins — which jams the text to the card's
	-- top-left corner and overflows it.
	local ass_nl = "\n"
	resume_overlay.res_x = w
	resume_overlay.res_y = h
	resume_overlay.data = string.format(
		"{\\an7\\pos(%d,%d)\\bord2\\blur0\\1c&H1C141C&\\3c&HB08FFF&\\alpha&H28&\\p1}%s{\\p0}",
		card_x,
		card_y,
		resume_card_path(card_w, card_h, clamp(math.floor(card_h * 0.13), 18, 34))
	)
		.. ass_nl
		.. string.format(
			"{\\an5\\bord3\\blur2\\shadow1\\shadowcolor&H66000000&\\fnSans\\b1\\fs%d\\pos(%d,%d)\\c&HFFFFFF&}%s",
			title_fs,
			cx,
			card_y + math.floor(card_h * 0.22),
			line1
		)
		.. ass_nl
		.. string.format(
			"{\\an5\\bord2\\blur1\\fnSans\\b1\\fs%d\\pos(%d,%d)\\c&HB08FFF&}%s",
			action_fs,
			cx,
			card_y + math.floor(card_h * 0.46),
			line2
		)
		.. ass_nl
		.. string.format(
			"{\\an5\\alpha&H00&\\bord2\\blur1\\fnSans\\fs%d\\pos(%d,%d)\\c&HDDDDDD&}%s",
			sub_fs,
			cx,
			card_y + math.floor(card_h * 0.65),
			line3
		)
		.. ass_nl
		.. string.format(
			"{\\an5\\bord2\\blur1\\fnSans\\b1\\fs%d\\pos(%d,%d)\\c&HFFFFFF&}%s",
			key_fs,
			cx,
			card_y + math.floor(card_h * 0.84),
			line4
		)
	resume_overlay:update()
end

local function commit_resume_choice(which)
	hide_resume_prompt()
	mp.set_property("user-data/kunai-resume-choice", which)
end

local function show_resume_prompt(at_sec)
	-- Dismiss the loading overlay so it doesn't overlap the resume prompt.
	if kunai_loading_text ~= "" then
		kunai_loading_text = ""
		loading_overlay.data = ""
		loading_overlay:remove()
		stop_loading_animation()
	end
	hide_resume_prompt()
	resume_deadline = mp.get_time() + RESUME_SECONDS
	draw_resume_prompt(at_sec)
	clear_resume_prompt_bindings()
	mp.add_forced_key_binding("Ctrl+r", "kunai-resume-r", function()
		commit_resume_choice("resume")
	end)
	mp.add_forced_key_binding("Alt+r", "kunai-resume-alt-r", function()
		commit_resume_choice("resume")
	end)
	mp.add_forced_key_binding("o", "kunai-resume-o", function()
		commit_resume_choice("start")
	end)
	mp.add_forced_key_binding("ENTER", "kunai-resume-enter", function()
		commit_resume_choice("resume")
	end)
	-- The card reads "Resume at mm:ss", so clicking it resumes. A left click
	-- used to dismiss it and play from 0:00 — the opposite of what the card
	-- offers. Clicks elsewhere on the video do nothing; ESC or a right click
	-- start over. Left alone, it resumes: nobody loses their place by not looking.
	-- All are scoped to while the prompt is shown (cleared on hide).
	mp.add_forced_key_binding("ESC", "kunai-resume-esc", function()
		commit_resume_choice("start")
	end)
	mp.add_forced_key_binding("MBTN_LEFT", "kunai-resume-mbtn-left", function(e)
		if e and e.event ~= "up" then
			return
		end
		local pos = mp.get_property_native("mouse-pos", {})
		local r = resume_card_rect
		if pos and pos.x and r and pos.x >= r.x and pos.x <= r.x + r.w and pos.y >= r.y and pos.y <= r.y + r.h then
			commit_resume_choice("resume")
		end
	end, { complex = true })
	mp.add_forced_key_binding("MBTN_RIGHT", "kunai-resume-mbtn-right", function()
		commit_resume_choice("start")
	end)
	mp.add_forced_key_binding("MBTN_MID", "kunai-resume-mbtn-mid", function()
		commit_resume_choice("resume")
	end)

	resume_prompt_timer = mp.add_periodic_timer(0.5, function()
		if mp.get_time() >= resume_deadline then
			commit_resume_choice("resume")
			return
		end
		draw_resume_prompt(at_sec)
	end)
end

mp.observe_property("user-data/kunai-resume-at", "native", function(_, val)
	local n = 0
	if type(val) == "number" then
		n = val
	elseif type(val) == "string" and val ~= "" then
		n = tonumber(val) or 0
	end
	if n > 0 then
		show_resume_prompt(n)
	else
		hide_resume_prompt()
	end
end)

local function rounded_rect_path(w, h, r)
	w = math.max(0, math.floor(w))
	h = math.max(0, math.floor(h))
	r = clamp(math.floor(r), 0, math.floor(math.min(w, h) * 0.5))
	if w <= 0 or h <= 0 then
		return ""
	end
	if r <= 0 then
		return string.format("m 0 0 l %d 0 l %d %d l 0 %d l 0 0", w, w, h, h)
	end

	local c = math.floor(r * 0.55228475 + 0.5)
	return string.format(
		"m %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d",
		r,
		0,
		w - r,
		0,
		w - r + c,
		0,
		w,
		r - c,
		w,
		r,
		w,
		h - r,
		w,
		h - r + c,
		w - r + c,
		h,
		w - r,
		h,
		r,
		h,
		r - c,
		h,
		0,
		h - r + c,
		0,
		h - r,
		0,
		r,
		0,
		r - c,
		r - c,
		0,
		r,
		0
	)
end

local function skip_icon_path(size)
	local s = math.floor(size)
	local gap = math.floor(s * 0.08)

	local t1_w = math.floor(s * 0.34)
	local t2_x = t1_w + gap
	local t2_w = math.floor(s * 0.34)
	local bar_x = t2_x + t2_w + gap
	local bar_w = math.max(3, math.floor(s * 0.10))

	local mid = math.floor(s * 0.5)

	return string.format(
		"m 0 0 l %d %d l 0 %d " .. "m %d 0 l %d %d l %d %d " .. "m %d 0 l %d 0 l %d %d l %d %d",
		t1_w,
		mid,
		s,
		t2_x,
		t2_x + t2_w,
		mid,
		t2_x,
		s,
		bar_x,
		bar_x + bar_w,
		bar_x + bar_w,
		s,
		bar_x,
		s
	)
end

local function clear_prompt_timers()
	if prompt_redraw_timer ~= nil then
		prompt_redraw_timer:kill()
		prompt_redraw_timer = nil
	end
	if prompt_hover_check_timer ~= nil then
		prompt_hover_check_timer:kill()
		prompt_hover_check_timer = nil
	end
	prompt_hover_armed = false
	prompt_deadline_wall = nil

	pcall(function()
		mp.remove_key_binding("kunai-skip-click")
	end)
end

local function hide_prompt_visual()
	clear_prompt_timers()
	overlay.data = ""
	overlay:remove()
end

local function layout_chip()
	local dim = mp.get_property_native("osd-dimensions", {})
	local w = dim.w or 1280
	local h = dim.h or 720

	-- Netflix-like responsive pill sizing.
	local chip_w = clamp(math.floor(w * 0.24), 330, 570)
	local chip_h = clamp(math.floor(h * 0.095), 76, 112)

	local mr = clamp(math.floor(w * 0.035), 28, 76)
	local mb = clamp(math.floor(h * 0.13), 84, 174)

	local x1 = w - mr
	local y1 = h - mb
	local x0 = x1 - chip_w
	local y0 = y1 - chip_h

	return w, h, chip_w, chip_h, x0, y0, x1, y1
end

local function hit_skip_chip(mx, my)
	local _, _, chip_w, chip_h, x0, y0 = layout_chip()
	return mx >= x0 and mx <= x0 + chip_w and my >= y0 and my <= y0 + chip_h
end

local function chip_hovered()
	local pos = mp.get_property_native("mouse-pos", {})
	if not pos or pos.x == nil or pos.y == nil then
		return false
	end

	return hit_skip_chip(pos.x, pos.y)
end

local draw_prompt_frame
local on_skip_click

local function arm_prompt_hover_check()
	if prompt_hover_check_timer ~= nil then
		return
	end

	prompt_hover_armed = true
	prompt_hover_check_timer = mp.add_periodic_timer(0.1, function()
		local skip_to = mp.get_property_number("user-data/kunai-skip-to", -1)
		if skip_to <= 0 then
			if prompt_hover_check_timer ~= nil then
				prompt_hover_check_timer:kill()
				prompt_hover_check_timer = nil
			end
			prompt_hover_armed = false
			return
		end

		if not prompt_hover_armed or not chip_hovered() then
			return
		end

		prompt_hover_armed = false
		if prompt_hover_check_timer ~= nil then
			prompt_hover_check_timer:kill()
			prompt_hover_check_timer = nil
		end

		prompt_deadline_wall = mp.get_time() + prompt_total_sec
		overlay.hidden = false
		draw_prompt_frame()
		prompt_redraw_timer = mp.add_periodic_timer(0.05, function()
			local st = mp.get_property_number("user-data/kunai-skip-to", -1)
			if st <= 0 then
				hide_prompt_visual()
				return
			end
			local rem = prompt_deadline_wall - mp.get_time()
			draw_prompt_frame()
			if rem <= 0 then
				if prompt_redraw_timer ~= nil then
					prompt_redraw_timer:kill()
					prompt_redraw_timer = nil
				end
				pcall(function() mp.remove_key_binding("kunai-skip-click") end)
				overlay.data = ""
				overlay:remove()
				prompt_deadline_wall = nil
				arm_prompt_hover_check()
			end
		end)
		mp.add_forced_key_binding("MBTN_LEFT", "kunai-skip-click", on_skip_click, { complex = true })
	end)
end

function draw_prompt_frame()
	if not prompt_deadline_wall then
		return
	end

	local skip_to = mp.get_property_number("user-data/kunai-skip-to", -1)
	if skip_to <= 0 then
		hide_prompt_visual()
		return
	end

	local w, h, chip_w, chip_h, x0, y0 = layout_chip()

	local remaining = prompt_deadline_wall - mp.get_time()
	if remaining < 0 then
		remaining = 0
	end

	local sec = math.max(0, math.ceil(remaining))
	local p = 1 - (remaining / prompt_total_sec)
	p = clamp(p, 0, 1)

	local hovered = chip_hovered()

	local pad = math.floor(chip_h * 0.16)
	local radius = clamp(math.floor(chip_h * 0.19), 14, 24)

	local icon_box = clamp(math.floor(chip_h * 0.48), 38, 54)
	local icon_size = clamp(math.floor(chip_h * 0.27), 22, 32)

	local title_fs = clamp(math.floor(chip_h * 0.32), 25, 39)
	local sub_fs = clamp(math.floor(chip_h * 0.17), 13, 20)

	local bar_h = clamp(math.floor(chip_h * 0.10), 6, 10)
	local bar_w = chip_w - (pad * 2)
	local fill_w = math.max(0, math.floor(bar_w * p))

	local label = prompt_label
	if label == "" then
		label = "Skip intro"
	end
	label = esc_ass(label)

	local subline
	if prompt_is_auto then
		subline = "Skipping in " .. tostring(sec) .. " s"
	else
		subline = "Press b or click"
	end
	subline = esc_ass(subline)

	local bg_path = rounded_rect_path(chip_w, chip_h, radius)
	local icon_bg_path = rounded_rect_path(icon_box, icon_box, math.floor(icon_box * 0.5))
	local bar_bg_path = rounded_rect_path(bar_w, bar_h, math.floor(bar_h * 0.5))
	local bar_fill_path = fill_w > 0 and rounded_rect_path(fill_w, bar_h, math.min(math.floor(bar_h * 0.5), math.floor(fill_w * 0.5))) or ""
	local icon_path = skip_icon_path(icon_size)

	local bg_alpha = hovered and "04" or "18"
	local border_alpha = hovered and "32" or "78"
	local fill_alpha = hovered and "00" or (prompt_is_auto and "08" or "18")
	local fill_color = prompt_is_auto and "H86F7A9&" or "H59D7FF&"

	local title_color = hovered and "HFFFFFF&" or "HF4F4F4&"
	local sub_color = hovered and "HE8E8E8&" or "HCFCFCF&"

	local icon_bg_x = x0 + pad
	local icon_bg_y = y0 + math.floor((chip_h - icon_box) * 0.42)
	local icon_x = icon_bg_x + math.floor((icon_box - icon_size) * 0.56)
	local icon_y = icon_bg_y + math.floor((icon_box - icon_size) * 0.5)

	local text_x = icon_bg_x + icon_box + math.floor(chip_h * 0.17)
	local title_y = y0 + math.floor(chip_h * 0.18)
	local sub_y = y0 + math.floor(chip_h * 0.55)
	local bar_y = y0 + chip_h - pad - bar_h

	local ass = table.concat({
		-- Big soft shadow.
		string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\blur4\\1c&H000000&\\1a&H70&\\p1}%s{\\p0}",
			x0 + 4,
			y0 + 5,
			bg_path
		),

		-- Main translucent dark pill.
		string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\blur0\\1c&H101010&\\1a&H%s&\\p1}%s{\\p0}",
			x0,
			y0,
			bg_alpha,
			bg_path
		),

		-- White border.
		string.format(
			"{\\an7\\pos(%d,%d)\\bord2\\3c&HFFFFFF&\\3a&H%s&\\1c&H101010&\\1a&HFF&\\p1}%s{\\p0}",
			x0,
			y0,
			border_alpha,
			bg_path
		),

		-- Icon well gives the asymmetrical skip glyph a stable visual anchor.
		string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&HFFFFFF&\\1a&HDC&\\p1}%s{\\p0}",
			icon_bg_x,
			icon_bg_y,
			icon_bg_path
		),

		-- Progress track.
		string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&H555555&\\1a&H38&\\p1}%s{\\p0}",
			x0 + pad,
			bar_y,
			bar_bg_path
		),

		fill_w > 0 and string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&%s\\1a&H%s&\\p1}%s{\\p0}",
			x0 + pad,
			bar_y,
			fill_color,
			fill_alpha,
			bar_fill_path
		) or "",

		-- Vector skip icon.
		string.format("{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&HFFFFFF&\\1a&H08&\\p1}%s{\\p0}", icon_x, icon_y, icon_path),

		-- Main label.
		string.format(
			"{\\an7\\pos(%d,%d)\\fs%d\\b1\\bord0\\shad0\\1c&%s}%s",
			text_x,
			title_y,
			title_fs,
			title_color,
			label
		),

		-- Helper text.
		string.format(
			"{\\an7\\pos(%d,%d)\\fs%d\\b0\\bord0\\shad0\\1c&%s}%s",
			text_x,
			sub_y,
			sub_fs,
			sub_color,
			subline
		),
	}, "\n")

	overlay.res_x = w
	overlay.res_y = h
	overlay.data = ass
	overlay:update()
end

function on_skip_click(e)
	if e and e.event ~= "up" then
		return
	end

	local pos = mp.get_property_native("mouse-pos", {})
	if not pos or not pos.x then
		return
	end

	if hit_skip_chip(pos.x, pos.y) and mp.get_property_number("user-data/kunai-skip-to", -1) > 0 then
		signal("skip")
	end
end

local function restart_skip_prompt()
	hide_prompt_visual()

	local skip_to = mp.get_property_number("user-data/kunai-skip-to", -1)
	if skip_to <= 0 then
		return
	end

	prompt_is_auto = user_text("user-data/kunai-skip-auto") == "1"

	prompt_label = user_text("user-data/kunai-skip-label", "Skip intro")
	if prompt_label == "" then
		prompt_label = "Skip intro"
	end

	local ms = mp.get_property_number("user-data/kunai-skip-prompt-ms", 0)
	if ms >= 1000 then
		prompt_total_sec = ms / 1000
	else
		prompt_total_sec = tonumber(o.prompt_seconds) or 3
	end

	if prompt_total_sec < 0.5 then
		prompt_total_sec = 3
	end

	prompt_deadline_wall = mp.get_time() + prompt_total_sec
	overlay.hidden = false

	draw_prompt_frame()

	prompt_redraw_timer = mp.add_periodic_timer(0.05, function()
		local st = mp.get_property_number("user-data/kunai-skip-to", -1)
		if st <= 0 then
			hide_prompt_visual()
			return
		end

		local rem = prompt_deadline_wall - mp.get_time()
		draw_prompt_frame()

		if rem <= 0 then
			if prompt_redraw_timer ~= nil then
				prompt_redraw_timer:kill()
				prompt_redraw_timer = nil
			end

			pcall(function()
				mp.remove_key_binding("kunai-skip-click")
			end)

			overlay.data = ""
			overlay:remove()
			prompt_deadline_wall = nil

			if prompt_is_auto then
				signal("auto-skip")
			else
				-- Netflix behaviour: chip faded; keep a cheap hover poll so it
				-- reappears from the hidden state while the skip zone is still active.
				arm_prompt_hover_check()
			end
		end
	end)

	mp.add_forced_key_binding("MBTN_LEFT", "kunai-skip-click", on_skip_click, { complex = true })
end

mp.observe_property("user-data/kunai-skip-rev", "native", function()
	restart_skip_prompt()
end)

local function navigation_block_reason(action)
	if action == "next" then
		return user_text("user-data/kunai-next-unavailable", "")
	end
	return user_text("user-data/kunai-previous-unavailable", "")
end

local function navigation_allowed(action)
	if action == "next" then
		return mp.get_property_bool("user-data/kunai-can-next", true)
	end
	return mp.get_property_bool("user-data/kunai-can-previous", true)
end

local function show_navigation_blocked(action)
	local message = navigation_block_reason(action)
	if message == "" then
		message = action == "next" and "This is the last episode" or "This is the first episode"
	end
	mp.osd_message(message, 2.5)
end

local function start_episode_transition(action)
	if not navigation_allowed(action) then
		show_navigation_blocked(action)
		return
	end
	local noun = action == "next" and "next" or "previous"
	mp.set_property("user-data/kunai-loading", "Loading the " .. noun .. " episode")
	sync_kunai_loading_text(mp.get_property_native("user-data/kunai-loading"))
	draw_kunai_loading_overlay()
	signal(action)
	mp.commandv("stop")
end

local function do_next()
	start_episode_transition("next")
end

local function do_previous()
	start_episode_transition("previous")
end

local function do_skip()
	if mp.get_property_number("user-data/kunai-skip-to", -1) > 0 then
		signal("skip")
	end
end

local function do_quality()
	mp.osd_message("Pick the quality in the terminal", 2.5)
	signal("quality")
end

local function do_source()
	mp.osd_message("Pick a source in the terminal", 2.5)
	signal("source")
end

local function do_cycle_source()
	mp.set_property("user-data/kunai-loading", "Trying the next source")
	sync_kunai_loading_text(mp.get_property_native("user-data/kunai-loading"))
	draw_kunai_loading_overlay()
	signal("cycle-source")
	mp.commandv("stop")
end

local function has_multiple_internal_audio_tracks()
	local tracks = mp.get_property_native("track-list", {})
	local count = 0
	for _, t in ipairs(tracks) do
		if t.type == "audio" then
			count = count + 1
		end
	end
	return count > 1
end

local function do_cycle_audio()
	if has_multiple_internal_audio_tracks() then
		mp.commandv("cycle", "audio")
		return
	end
	mp.set_property("user-data/kunai-loading", "Switching between sub and dub")
	sync_kunai_loading_text(mp.get_property_native("user-data/kunai-loading"))
	draw_kunai_loading_overlay()
	signal("cycle-audio")
	mp.commandv("stop")
end

local function do_refresh()
	mp.set_property("user-data/kunai-loading", "Reloading the stream")
	sync_kunai_loading_text(mp.get_property_native("user-data/kunai-loading"))
	draw_kunai_loading_overlay()
	signal("refresh")
	mp.commandv("stop")
end

local function do_copy_share()
	mp.osd_message("Copying a link to this moment", 2)
	signal("copy-share")
end

-- `?`: what the keys do, over the video. mpv's own `?` lists every binding it
-- has; this lists the ones people use, and stays until it is dismissed.
local help_overlay = mp.create_osd_overlay("ass-events")
help_overlay.z = 1800
local help_open = false

local function help_rows()
	local rows = {}
	local function add(key, does)
		rows[#rows + 1] = { key, does }
	end
	local episodes = navigation_allowed("next") or navigation_allowed("previous")
	add("space", "pause")
	if episodes then
		add("n   p", "next, previous episode")
		add("e", "pick an episode")
	end
	add("b", "skip intro, recap or credits")
	add("o", "source")
	add("k", "quality")
	add("v   j", "hide subtitles, change language")
	add("A", "sound, sub or dub")
	add("ctrl+r", "reload the stream")
	add("ctrl+shift+s", "copy a link to this moment")
	add("q", "stop")
	return rows
end

local function draw_help()
	local dim = mp.get_property_native("osd-dimensions", {})
	local w = dim.w or 1280
	local h = dim.h or 720
	local rows = help_rows()
	-- Sized from the height, then held to the width, so a small window still fits.
	local fs = clamp(math.floor(math.min(h * 0.032, w * 0.03)), 11, 34)
	local line = math.floor(fs * 1.6)
	local pad = math.floor(fs * 1.5)
	local key_w = math.floor(fs * 6.6)
	local card_w = math.min(w, key_w + math.floor(fs * 15.5) + pad * 2)
	local card_h = math.min(h, line * #rows + pad * 2 - (line - fs))
	local x = math.floor((w - card_w) / 2)
	local y = math.floor((h - card_h) / 2)
	local parts = {
		string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&H101010&\\1a&H18&\\p1}%s{\\p0}",
			x,
			y,
			resume_card_path(card_w, card_h, math.floor(fs * 0.7))
		),
	}
	for index, row in ipairs(rows) do
		local row_y = y + pad + (index - 1) * line
		parts[#parts + 1] = string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\fnSans\\b1\\fs%d\\1c&HFFFFFF&}%s",
			x + pad,
			row_y,
			fs,
			esc_ass(row[1])
		)
		parts[#parts + 1] = string.format(
			"{\\an7\\pos(%d,%d)\\bord0\\shad0\\fnSans\\b0\\fs%d\\1c&HD0D0D0&}%s",
			x + pad + key_w,
			row_y,
			fs,
			esc_ass(row[2])
		)
	end
	help_overlay.res_x = w
	help_overlay.res_y = h
	help_overlay.data = table.concat(parts, "\n")
	help_overlay:update()
end

local function close_help()
	if not help_open then
		return
	end
	help_open = false
	mp.remove_key_binding("kunai-help-esc")
	mp.remove_key_binding("kunai-help-click")
	help_overlay.data = ""
	help_overlay:remove()
end

local function toggle_help()
	if help_open then
		close_help()
		return
	end
	help_open = true
	draw_help()
	mp.add_forced_key_binding("ESC", "kunai-help-esc", close_help)
	mp.add_forced_key_binding("MBTN_LEFT", "kunai-help-click", close_help)
end

mp.observe_property("osd-dimensions", "native", function()
	if help_open then
		draw_help()
	end
end)
mp.register_event("end-file", close_help)

mp.add_forced_key_binding("?", "kunai-help", toggle_help, { repeatable = false })

mp.add_forced_key_binding("ctrl+shift+s", "kunai-copy-share", do_copy_share, { repeatable = false })

mp.add_forced_key_binding("n", "kunai-next", do_next, { repeatable = false })
mp.add_forced_key_binding("N", "kunai-next-shift", do_next, { repeatable = false })

mp.add_forced_key_binding("p", "kunai-prev", do_previous, { repeatable = false })
mp.add_forced_key_binding("P", "kunai-prev-shift", do_previous, { repeatable = false })

-- Media keys that reach mpv itself (the mpv window has focus, or the macOS /
-- Windows media-key path) arrive as NEXT / PREV. mpv's defaults map them to
-- playlist-next/prev, a no-op in Kunai's one-file sessions, so route them to
-- the episode actions instead. Not covered: desktops that grab media keys and
-- talk MPRIS — mpv-mpris calls playlist_next/prev directly and reports
-- CanGoNext=false for a one-item playlist, so those keys never get here.
mp.add_forced_key_binding("NEXT", "kunai-next-media", do_next, { repeatable = false })
mp.add_forced_key_binding("PREV", "kunai-prev-media", do_previous, { repeatable = false })

-- Skip intro / recap / credits.
-- Safe: does nothing unless user-data/kunai-skip-to is active.
mp.add_key_binding("b", "kunai-skip", do_skip, { repeatable = false })
-- Keys in the mpv window mean what `?` help says they mean in the terminal
-- (the `player` scope in apps/cli/src/app-shell/keybindings.ts, which
-- `mpv-bridge-keys.test.ts` checks against this file). They used to diverge:
-- s/S chose a source, a/d cycled audio and v/V picked quality here, while the
-- help said reload subtitles / return to search, autoplay / diagnostics, and
-- left mpv's own v (subtitle visibility) alone.
--
-- A help key the bridge has no verb for is sent as `key:<binding id>`; the
-- terminal resolves that id through the same handler a keypress there uses.
local function help_key(binding_id)
	return function()
		signal("key:" .. binding_id)
	end
end

mp.add_forced_key_binding("k", "kunai-quality", do_quality, { repeatable = false })
mp.add_forced_key_binding("K", "kunai-quality-shift", do_quality, { repeatable = false })

-- Source: o picks (as in the terminal); c cycles to the next one in place.
mp.add_forced_key_binding("o", "kunai-source", do_source, { repeatable = false })
mp.add_forced_key_binding("c", "kunai-cycle-source", do_cycle_source, { repeatable = false })
mp.add_forced_key_binding("C", "kunai-cycle-source-shift", do_cycle_source, { repeatable = false })

-- Audio: A cycles internal tracks, or switches the Sub/Dub variant.
mp.add_forced_key_binding("A", "kunai-cycle-audio", do_cycle_audio, { repeatable = false })

local HELP_KEYS = {
	{ "s", "player-reload-subtitles" },
	{ "S", "player-return-search" },
	{ "a", "player-autoplay" },
	{ "u", "player-autoskip" },
	{ "x", "player-stop-after-current" },
	{ "e", "player-episode" },
	{ "F", "player-fallback" },
	{ "l", "player-favorite" },
	{ "m", "title-control-menu" },
	{ "d", "player-diagnostics" },
	{ "w", "player-up-next" },
	{ "B", "player-skipped" },
	{ "t", "player-together" },
	{ "y", "player-leave-room" },
}
for _, entry in ipairs(HELP_KEYS) do
	mp.add_forced_key_binding(entry[1], "kunai-help-" .. entry[2], help_key(entry[2]), { repeatable = false })
end

-- Same episode: re-resolve the stream URL (cache bust) and resume from the saved position.
mp.add_key_binding("ctrl+r", "kunai-refresh", do_refresh, { repeatable = false })

-- Seek to the last saved history position for the current episode without re-resolving.
local function do_resume_seek()
	signal("resume-seek")
end
mp.add_key_binding("Alt+r", "kunai-resume-seek", do_resume_seek, { repeatable = false })
