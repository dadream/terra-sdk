'use strict'

// Repository-specific test endpoints and protocols. Keep this denylist
// outside every distributable, including the standalone source archive.
module.exports = /49\.233\.185\.96|powermap|\/mnt\/1t\/|\/home\/holo\/|x-terra-imagery-stream|application\/vnd\.terra\.tiles-v[12]|\/__local\/imagery\/|BING_MAPS_KEY|TERRA_LOCAL_BING|TERRA_ESRI_TOKEN/i
