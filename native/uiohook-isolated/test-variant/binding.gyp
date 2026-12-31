{
  'targets': [
    {
      'target_name': 'uiohook_isolated_test',
      'sources': [
        '../src/isolated_core.c',
        '../src/addon.c',
        '../src/napi_helpers.c',
        'synthetic_worker.c'
      ],
      'include_dirs': [
        '../src',
        '../libuiohook/include'
      ],
      'defines': [
        'NAPI_VERSION=8',
        'ISO_TEST_VARIANT',
        'ISO_VARIANT_NAME="test"'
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
      'target_name': 'uiohook_isolated_workerctrl_test',
      'sources': [
        '../src/isolated_core.c',
        '../src/addon.c',
        '../src/napi_helpers.c',
        '../src/uiohook_worker_real.c',
        'substitute_hook.c'
      ],
      'include_dirs': [
        '../src',
        '../libuiohook/include',
        '.'
      ],
      'defines': [
        'NAPI_VERSION=8',
        'ISO_TEST_VARIANT',
        'ISO_WORKERCTRL_TEST',
        'ISO_VARIANT_NAME="workerctrl-test"'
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
    }
  ]
}
