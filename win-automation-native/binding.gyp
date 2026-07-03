{
  "targets": [
    {
      "target_name": "win_automation",
      "conditions": [
        ["OS=='win'", {
          "sources": [ "addon.cpp" ],
          "include_dirs": [
            "<!@(node -p \"require('node-addon-api').include\")"
          ],
          "dependencies": [
            "<!(node -p \"require('node-addon-api').gyp\")"
          ],
          "libraries": [
            "user32.lib"
          ],
          "defines": [ "NAPI_DISABLE_CPP_EXCEPTIONS" ]
        }, {
          "sources": [],
          "type": "none"
        }]
      ]
    }
  ]
}


