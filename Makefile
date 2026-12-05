SHARED_FILES = background.js content.js options.html options.js icon.png LICENSE
FIREFOX_ID = better-meet@dan2k3k4.github.io
SAFARI_RESOURCES = safari/Better Meet/Better Meet Extension/Resources

.PHONY: all zip chrome firefox safari test clean

all: chrome firefox safari

zip: all

chrome:
	rm -rf dist/chrome dist/better-meet-chrome.zip
	mkdir -p dist/chrome/icons
	cp $(SHARED_FILES) manifest.json dist/chrome/
	cp icons/icon-48.png icons/icon-96.png icons/icon-128.png icons/icon-256.png icons/icon-512.png dist/chrome/icons/
	cd dist/chrome && zip -r ../better-meet-chrome.zip .

firefox:
	rm -rf dist/firefox dist/better-meet-firefox.zip
	mkdir -p dist/firefox/icons
	cp $(SHARED_FILES) dist/firefox/
	cp icons/icon-48.png icons/icon-96.png icons/icon-128.png icons/icon-256.png icons/icon-512.png dist/firefox/icons/
	jq --arg id "$(FIREFOX_ID)" \
		'del(.background.service_worker) | .background.scripts = ["background.js"] | .browser_specific_settings = {gecko: {id: $$id, strict_min_version: "140.0", data_collection_permissions: {required: ["none"]}}}' \
		manifest.json > dist/firefox/manifest.json
	cd dist/firefox && zip -r ../better-meet-firefox.zip .

safari:
	rm -rf dist/safari dist/better-meet-safari.zip
	mkdir -p dist/safari/icons
	cp $(SHARED_FILES) dist/safari/
	cp icons/icon-48.png icons/icon-96.png icons/icon-128.png icons/icon-256.png icons/icon-512.png dist/safari/icons/
	jq '.permissions |= map(select(. != "notifications")) | del(.options_ui.open_in_tab)' manifest.json > dist/safari/manifest.json
	cd dist/safari && zip -r ../better-meet-safari.zip .
	if [ -d "$(SAFARI_RESOURCES)" ]; then \
		rm -rf "$(SAFARI_RESOURCES)/icons"; \
		cp -R dist/safari/. "$(SAFARI_RESOURCES)/"; \
	fi
	if [ -f "safari/Better Meet/Better Meet.xcodeproj/project.xcproj" ]; then \
		VER=$$(jq -r .version manifest.json); \
		perl -pi -e 's/"MARKETING_VERSION": "[^"]+"/"MARKETING_VERSION": "'"$$VER"'"/g' "safari/Better Meet/Better Meet.xcodeproj/project.xcproj"; \
	fi

test: all
	for f in *.js; do node --check "$$f"; done
	jq empty manifest.json
	jq -e '.description | length <= 132' manifest.json
	node --test tests/extension.test.mjs

clean:
	rm -rf dist better-meet.zip
