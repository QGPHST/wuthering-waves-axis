{
  'targets': [
    {
      'target_name': 'uiohook_isolated',
      'dependencies': ['libuiohook'],
      'sources': [
        'src/isolated_core.c',
        'src/addon.c',
        'src/napi_helpers.c',
        'src/uiohook_worker_real.c'
      ],
      'include_dirs': [
        'libuiohook/include',
        'src'
      ],
      'defines': [
        'NAPI_VERSION=8',
        'ISO_VARIANT_NAME="production"'
      ],
      'conditions': [
        ['OS=="win"', {
          'msvs_settings': {
            'VCCLCompilerTool': {
              'ExceptionHandling': 1,
              'WarningLevel': 3
            }
          }
        }]
      ]
    },
    {
      'target_name': 'libuiohook',
      'type': 'static_library',
      'sources': [
        'libuiohook/src/logger.c'
      ],
      'include_dirs': [
        'libuiohook/include',
        'libuiohook/src'
      ],
      'conditions': [
        ['OS=="win"', {
          'sources': [
            'libuiohook/src/windows/input_helper.c',
            'libuiohook/src/windows/input_hook.c',
            'libuiohook/src/windows/post_event.c',
            'libuiohook/src/windows/system_properties.c'
          ],
          'include_dirs': [
            'libuiohook/src/windows'
          ]
        }]
      ]
    }
  ]
}
