local options = { seconds = -1, obsolete = "" }
require("mp.options").read_options(options, "telestash-resume")
local join_path = require("mp.utils").join_path

local first = true
local clear_obsolete = false
mp.add_hook("on_load", 50, function()
    clear_obsolete = first
    if not first then return end
    first = false
    if options.seconds >= 0 then
        mp.set_property("file-local-options/resume-playback", "no")
        mp.set_property("file-local-options/start", tostring(options.seconds))
    end
end)

mp.register_event("playback-restart", function()
    if not clear_obsolete then return end
    clear_obsolete = false
    local dir = mp.get_property("options/watch-later-dir")
    if not dir or dir == "" then return end
    for name in options.obsolete:gmatch("[^:]+") do
        if #name == 32 and name:match("^%x+$") then
            os.remove(join_path(dir, name))
        end
    end
end)
