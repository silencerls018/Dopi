import { createTheme } from '@mantine/core'

export const oxlycDesignTokens = {
  radius: {
    sharp: '0px',
    field: '6px',
    panel: '10px',
    modal: '14px',
    pill: '999px'
  },
  spacing: {
    1: '4px',
    2: '8px',
    3: '12px',
    4: '16px',
    5: '20px',
    6: '24px',
    8: '32px',
    10: '40px'
  },
  fontSize: {
    micro: '11px',
    caption: '12px',
    bodySm: '13px',
    body: '14px',
    title: '16px',
    h2: '20px',
    h1: '24px'
  },
  lineHeight: {
    micro: '14px',
    caption: '16px',
    bodySm: '18px',
    body: '20px',
    title: '22px',
    h2: '26px',
    h1: '30px'
  },
  shadow: {
    subtle: '0 10px 24px rgba(0, 0, 0, 0.18)',
    panel: '0 18px 40px rgba(0, 0, 0, 0.28)',
    modal: '0 28px 64px rgba(0, 0, 0, 0.4)'
  }
} as const

// Mantine 字体与 CSS/Tailwind 共用同一真相源（oxlyc-tokens.css）——否则会出现
// 「Mantine 组件用系统字体、其余 UI 用打包的 Inter Variable」两套字体并排的不一致
// （2026-06-21 实测 Mantine 408px vs CSS 432px 的根因）。指向 var 后两边都吃 Inter/Fraunces Variable。
const sansSerifFontFamily = 'var(--oxlyc-font-sans)'
const monospaceFontFamily = 'var(--oxlyc-font-mono)'

export function buildOxlycTheme() {
  return createTheme({
    focusRing: 'auto',
    cursorType: 'pointer',
    defaultRadius: 'xs',
    primaryColor: 'dark',
    primaryShade: { light: 6, dark: 4 },
    fontFamily: sansSerifFontFamily,
    fontFamilyMonospace: monospaceFontFamily,
    radius: {
      xs: oxlycDesignTokens.radius.field,
      sm: oxlycDesignTokens.radius.panel,
      md: oxlycDesignTokens.radius.modal,
      lg: oxlycDesignTokens.radius.modal,
      xl: oxlycDesignTokens.radius.modal
    },
    spacing: {
      xs: oxlycDesignTokens.spacing[2],
      sm: oxlycDesignTokens.spacing[3],
      md: oxlycDesignTokens.spacing[4],
      lg: oxlycDesignTokens.spacing[5],
      xl: oxlycDesignTokens.spacing[6]
    },
    fontSizes: {
      xs: oxlycDesignTokens.fontSize.micro,
      sm: oxlycDesignTokens.fontSize.caption,
      md: oxlycDesignTokens.fontSize.bodySm,
      lg: oxlycDesignTokens.fontSize.body,
      xl: oxlycDesignTokens.fontSize.title
    },
    lineHeights: {
      xs: oxlycDesignTokens.lineHeight.micro,
      sm: oxlycDesignTokens.lineHeight.caption,
      md: oxlycDesignTokens.lineHeight.bodySm,
      lg: oxlycDesignTokens.lineHeight.body,
      xl: oxlycDesignTokens.lineHeight.title
    },
    headings: {
      fontFamily: sansSerifFontFamily,
      fontWeight: '700',
      textWrap: 'balance',
      sizes: {
        h1: {
          fontSize: oxlycDesignTokens.fontSize.h1,
          lineHeight: oxlycDesignTokens.lineHeight.h1
        },
        h2: {
          fontSize: oxlycDesignTokens.fontSize.h2,
          lineHeight: oxlycDesignTokens.lineHeight.h2,
          fontWeight: '650'
        },
        h3: {
          fontSize: oxlycDesignTokens.fontSize.title,
          lineHeight: oxlycDesignTokens.lineHeight.title,
          fontWeight: '650'
        },
        h4: {
          fontSize: oxlycDesignTokens.fontSize.body,
          lineHeight: oxlycDesignTokens.lineHeight.body,
          fontWeight: '650'
        },
        h5: {
          fontSize: oxlycDesignTokens.fontSize.bodySm,
          lineHeight: oxlycDesignTokens.lineHeight.bodySm,
          fontWeight: '600'
        },
        h6: {
          fontSize: oxlycDesignTokens.fontSize.caption,
          lineHeight: oxlycDesignTokens.lineHeight.caption,
          fontWeight: '600'
        }
      }
    },
    shadows: {
      xs: oxlycDesignTokens.shadow.subtle,
      sm: oxlycDesignTokens.shadow.subtle,
      md: oxlycDesignTokens.shadow.panel,
      lg: oxlycDesignTokens.shadow.modal,
      xl: oxlycDesignTokens.shadow.modal
    },
    other: {
      design: oxlycDesignTokens
    },
    components: {
      Button: {
        defaultProps: {
          radius: 'xs',
          size: 'sm'
        },
        styles: {
          root: {
            fontWeight: 600,
            letterSpacing: '0.01em'
          }
        }
      },
      ActionIcon: {
        defaultProps: {
          radius: 'xs',
          size: 'md',
          variant: 'subtle'
        }
      },
      TextInput: {
        defaultProps: {
          radius: 'xs',
          size: 'sm'
        }
      },
      PasswordInput: {
        defaultProps: {
          radius: 'xs',
          size: 'sm'
        }
      },
      NumberInput: {
        defaultProps: {
          radius: 'xs',
          size: 'sm'
        }
      },
      Textarea: {
        defaultProps: {
          radius: 'xs',
          size: 'sm',
          autosize: true,
          minRows: 3
        }
      },
      Select: {
        defaultProps: {
          radius: 'xs',
          size: 'sm'
        }
      },
      MultiSelect: {
        defaultProps: {
          radius: 'xs',
          size: 'sm'
        }
      },
      Card: {
        defaultProps: {
          radius: 'sm',
          padding: 'md'
        },
      },
      Paper: {
        defaultProps: {
          radius: 'sm'
        }
      },
      Modal: {
        defaultProps: {
          radius: 'md',
          shadow: 'lg'
        }
      },
      Drawer: {
        defaultProps: {
          radius: 'sm',
          shadow: 'lg'
        }
      },
      Menu: {
        defaultProps: {
          radius: 'sm',
          shadow: 'md'
        }
      },
      Popover: {
        defaultProps: {
          radius: 'sm',
          shadow: 'md'
        }
      },
      Tabs: {
        defaultProps: {
          radius: 'sm'
        }
      },
      Badge: {
        defaultProps: {
          radius: 999
        },
        styles: {
          root: {
            fontWeight: 600,
            letterSpacing: '0.02em'
          }
        }
      },
      Tooltip: {
        defaultProps: {
          openDelay: 140
        }
      },
      Notification: {
        defaultProps: {
          radius: 'md',
          withBorder: true,
          classNames: { root: 'oxlyc-notice', closeButton: 'oxlyc-feedback__close' }
        },
        styles: {
          root: {
            minHeight: '56px',
            padding: '12px 14px',
            backgroundColor: 'var(--oxlyc-paper)',
            borderColor: 'var(--oxlyc-line)',
            boxShadow: 'var(--oxlyc-shadow-md)'
          },
          icon: {
            width: '28px',
            height: '28px',
            minWidth: '28px',
            marginInlineEnd: oxlycDesignTokens.spacing[2],
            backgroundColor: 'transparent',
            color: 'var(--notification-color, var(--oxlyc-accent))'
          },
          body: {
            marginInlineEnd: oxlycDesignTokens.spacing[1]
          },
          description: {
            color: 'var(--oxlyc-ink-80)',
            fontSize: oxlycDesignTokens.fontSize.bodySm,
            lineHeight: oxlycDesignTokens.lineHeight.bodySm
          },
          closeButton: {
            color: 'var(--oxlyc-ink-40)',
            borderRadius: oxlycDesignTokens.radius.field
          }
        }
      }
    }
  })
}
