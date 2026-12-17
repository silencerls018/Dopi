import type { PackageMode, PackageScope } from '../../../electron/shared/projectPackage'

const shot1 = new URL('../../../resources/onboarding-demo/shot-1.jpg', import.meta.url).href
const shot2 = new URL('../../../resources/onboarding-demo/shot-2.jpg', import.meta.url).href
const shot3 = new URL('../../../resources/onboarding-demo/shot-3.jpg', import.meta.url).href
const shot5 = new URL('../../../resources/onboarding-demo/shot-5.jpg', import.meta.url).href
const shot6 = new URL('../../../resources/onboarding-demo/shot-6.jpg', import.meta.url).href
const shot7 = new URL('../../../resources/onboarding-demo/shot-7.jpg', import.meta.url).href
const shot8 = new URL('../../../resources/onboarding-demo/shot-8.jpg', import.meta.url).href

// Share the public demo stills and SVG definitions across both cards.
export function ArchiveArtDefs({ prefix }: { prefix: string }) {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <image id={prefix + 's1'} width="100" height="100" href={shot1} />
        <image id={prefix + 's2'} width="100" height="100" href={shot2} />
        <image id={prefix + 's3'} width="100" height="100" href={shot3} />
        <image id={prefix + 's5'} width="100" height="100" href={shot5} />
        <image id={prefix + 's6'} width="100" height="100" href={shot6} />
        <image id={prefix + 's7'} width="100" height="100" href={shot7} />
        <image id={prefix + 's8'} width="100" height="100" href={shot8} />
        <clipPath id={prefix + 'clip'}>
          <rect width="100" height="100" rx="5" />
        </clipPath>
        <filter id={prefix + 'drop'} x="-50%" y="-55%" width="200%" height="240%" colorInterpolationFilters="sRGB">
          <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#32243E" floodOpacity=".16" />
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.3" floodColor="#33284a" floodOpacity=".12" />
        </filter>
        <linearGradient id={prefix + 'paper'} x2=".3" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#f7f6fb" />
        </linearGradient>
        <linearGradient id={prefix + 'folderBack'} x2=".26" y2="1">
          <stop stopColor="#ecbb61" />
          <stop offset="1" stopColor="#aa551d" />
        </linearGradient>
        <linearGradient id={prefix + 'folderFace'} x2=".06" y2="1">
          <stop stopColor="#ffe6aa" />
          <stop offset=".05" stopColor="#ffda89" />
          <stop offset=".84" stopColor="#efad4b" />
          <stop offset="1" stopColor="#eaa142" />
        </linearGradient>
        <linearGradient id={prefix + 'foil'} x2=".25" y2="1">
          <stop stopColor="#fff" stopOpacity=".4" />
          <stop offset=".38" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#ffd583" stopOpacity=".35" />
        </linearGradient>
        <symbol id={prefix + 'cursor'} viewBox="0 0 28 32">
          <path
            d="M2 3q-.3-2 1.5-1l22 13q2 1.5-.5 2.2l-8 2-5.3 10q-1 2-1.8 0Z"
            fill="#7056dc"
            stroke="white"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </symbol>
      </defs>
    </svg>
  )
}

export function ArchiveArt({ type, prefix }: { type: PackageMode | PackageScope | 'zip'; prefix: string }) {
  if (type === 'canvas')
    return (
      <span className="archive-art" aria-hidden="true">
        <svg viewBox="0 0 320 178">
          <g fill="none" stroke="#9886db" strokeWidth="1.8">
            <path d="M115 49C144 49 134 90 164 90" />
            <path d="M116 126C144 126 133 90 164 90" />
          </g>
          <g transform="translate(54 19) rotate(0 30.5 30)">
            <g filter={'url(#' + prefix + 'drop)'}>
              <rect width="61" height="60" rx="6" fill={'url(#' + prefix + 'paper)'} stroke="#fff" strokeWidth=".9" />
              <svg
                x="4"
                y="4"
                width="53"
                height="52"
                viewBox="0 0 100 100"
                preserveAspectRatio="xMidYMid slice"
                overflow="hidden"
              >
                <use href={'#' + prefix + 's5'} clipPath={'url(#' + prefix + 'clip)'} />
              </svg>
            </g>
          </g>
          <g transform="translate(54 96) rotate(0 30.5 30)">
            <g filter={'url(#' + prefix + 'drop)'}>
              <rect width="61" height="60" rx="6" fill={'url(#' + prefix + 'paper)'} stroke="#fff" strokeWidth=".9" />
              <svg
                x="4"
                y="4"
                width="53"
                height="52"
                viewBox="0 0 100 100"
                preserveAspectRatio="xMidYMid slice"
                overflow="hidden"
              >
                <use href={'#' + prefix + 's2'} clipPath={'url(#' + prefix + 'clip)'} />
              </svg>
            </g>
          </g>
          <circle cx="115" cy="49" r="3" fill="white" stroke="#8c7ece" strokeWidth="1.6" />
          <circle cx="115" cy="126" r="3" fill="white" stroke="#8c7ece" strokeWidth="1.6" />
          <g className="lift">
            <g transform="translate(165 39) rotate(0 52 51)">
              <g filter={'url(#' + prefix + 'drop)'}>
                <rect
                  width="104"
                  height="102"
                  rx="7"
                  fill={'url(#' + prefix + 'paper)'}
                  stroke="#fff"
                  strokeWidth=".9"
                />
                <svg
                  x="5"
                  y="5"
                  width="94"
                  height="92"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's6'} clipPath={'url(#' + prefix + 'clip)'} />
                </svg>
              </g>
            </g>
            <rect x="160" y="34" width="114" height="112" rx="4" fill="none" stroke="#8574de" strokeWidth="1.3" />
            <rect
              x="157.3"
              y="31.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <rect
              x="271.3"
              y="31.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <rect
              x="157.3"
              y="143.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <rect
              x="271.3"
              y="143.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <circle cx="165" cy="90" r="3.5" fill="white" stroke="#8c7ece" strokeWidth="1.6" />
            <g className="tip">
              <use
                href={'#' + prefix + 'cursor'}
                x="244"
                y="116"
                width="25"
                height="29"
                filter={'url(#' + prefix + 'drop)'}
              />
            </g>
          </g>
        </svg>
      </span>
    )
  if (type === 'project')
    return (
      <span className="archive-art" aria-hidden="true">
        <svg viewBox="0 0 320 178">
          <g transform="translate(0 2)">
            <g filter={'url(#' + prefix + 'drop)'}>
              <path
                d="M81 139 75 56Q74 46 84 46H124Q128 46 133 51L139 58H226Q240 58 239 70L236 141Q236 151 222 151H93Q81 151 81 139Z"
                fill={'url(#' + prefix + 'folderBack)'}
                stroke="#c6842d"
                strokeWidth=".7"
              />
            </g>
            <g className="leaf">
              <g transform="translate(91 34) rotate(-13 38 49)">
                <g filter={'url(#' + prefix + 'drop)'}>
                  <rect
                    width="76"
                    height="98"
                    rx="5"
                    fill={'url(#' + prefix + 'paper)'}
                    stroke="#fff"
                    strokeWidth=".9"
                  />
                  <svg
                    x="4"
                    y="4"
                    width="68"
                    height="76"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="xMidYMid slice"
                    overflow="hidden"
                  >
                    <use href={'#' + prefix + 's1'} clipPath={'url(#' + prefix + 'clip)'} />
                  </svg>
                </g>
              </g>
            </g>
            <g className="film">
              <g transform="translate(171 26) rotate(14 35 51)" filter={'url(#' + prefix + 'drop)'}>
                <rect width="69" height="104" rx="3" fill="#36333a" />
                <path d="M6 5v94" stroke="#f4ebd3" strokeWidth="4.4" strokeDasharray="4 4.7" />
                <path d="M63 5v94" stroke="#f4ebd3" strokeWidth="4.4" strokeDasharray="4 4.7" />
                <svg
                  x="12"
                  y="5"
                  width="45"
                  height="36"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's3'} />
                </svg>
                <svg
                  x="12"
                  y="46"
                  width="45"
                  height="36"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's5'} />
                </svg>
              </g>
            </g>
            <g className="tab">
              <g transform="translate(123 17) rotate(1 42 50)">
                <g filter={'url(#' + prefix + 'drop)'}>
                  <rect
                    width="84"
                    height="100"
                    rx="6"
                    fill={'url(#' + prefix + 'paper)'}
                    stroke="#fff"
                    strokeWidth=".9"
                  />
                  <svg
                    x="4"
                    y="4"
                    width="76"
                    height="78"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="xMidYMid slice"
                    overflow="hidden"
                  >
                    <use href={'#' + prefix + 's8'} clipPath={'url(#' + prefix + 'clip)'} />
                  </svg>
                </g>
              </g>
            </g>
            <g className="front">
              <path
                d="M79 142 70 86Q68 76 79 76H135Q140 76 145 72L151 67Q155 64 162 64H240Q252 64 249 77L239 142Q237 153 224 153H94Q81 153 79 142Z"
                fill={'url(#' + prefix + 'folderFace)'}
                stroke="#dda245"
                strokeWidth="1"
              />
              <path
                d="M71 86Q70 77 79 77H135Q140 77 145 73L151 68Q155 65 162 65H240Q251 65 248 77"
                fill="none"
                stroke="#fff0c1"
                strokeWidth="2"
              />
              <path
                d="M71 83Q77 81 96 80L247 78 238 142Q237 152 224 152H94Q82 152 81 141Z"
                fill={'url(#' + prefix + 'foil)'}
              />
              <g transform="translate(148 98)" fill="#a45c1f" opacity=".53">
                <rect width="11" height="11" rx="1.5" />
                <rect y="12.5" width="11" height="11" rx="1.5" />
                <rect x="12.5" y="12.5" width="11" height="11" rx="1.5" />
              </g>
              <path d="M90 147h140" stroke="#ffdc8d" strokeLinecap="round" strokeWidth=".8" />
            </g>
          </g>
        </svg>
      </span>
    )
  if (type === 'media')
    return (
      <span className="archive-art" aria-hidden="true">
        <svg viewBox="0 0 320 178">
          <g className="leaf">
            <g transform="translate(64 37) rotate(-14 51 57)">
              <g filter={'url(#' + prefix + 'drop)'}>
                <rect
                  width="102"
                  height="114"
                  rx="6"
                  fill={'url(#' + prefix + 'paper)'}
                  stroke="#fff"
                  strokeWidth=".9"
                />
                <svg
                  x="5"
                  y="5"
                  width="92"
                  height="95"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's6'} clipPath={'url(#' + prefix + 'clip)'} />
                </svg>
              </g>
            </g>
          </g>
          <g className="film">
            <g transform="translate(152 37) rotate(14 51.5 57)">
              <g filter={'url(#' + prefix + 'drop)'}>
                <rect
                  width="103"
                  height="114"
                  rx="6"
                  fill={'url(#' + prefix + 'paper)'}
                  stroke="#fff"
                  strokeWidth=".9"
                />
                <svg
                  x="5"
                  y="5"
                  width="93"
                  height="95"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's3'} clipPath={'url(#' + prefix + 'clip)'} />
                </svg>
              </g>
            </g>
          </g>
          <g className="lift">
            <g transform="translate(103 21) rotate(-2 57 66)">
              <g filter={'url(#' + prefix + 'drop)'}>
                <rect
                  width="114"
                  height="132"
                  rx="7"
                  fill={'url(#' + prefix + 'paper)'}
                  stroke="#fff"
                  strokeWidth=".9"
                />
                <svg
                  x="5"
                  y="5"
                  width="104"
                  height="107"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's7'} clipPath={'url(#' + prefix + 'clip)'} />
                </svg>
              </g>
            </g>
          </g>
        </svg>
      </span>
    )
  if (type === 'edit')
    return (
      <span className="archive-art" aria-hidden="true">
        <svg viewBox="0 0 320 178">
          <g filter={'url(#' + prefix + 'drop)'}>
            <rect x="57" y="23" width="204" height="132" rx="10" fill="#f9f9ff" stroke="#d1cfea" strokeWidth="1" />
            <path d="M58 45h202" stroke="#dfdded" />
            <path d="M70 35h22" stroke="#b0aaca" strokeDasharray=".1 8" strokeWidth="4.3" strokeLinecap="round" />
            <rect x="137" y="33" width="45" height="4" fill="#e5e4f1" rx="2" />
          </g>
          <path d="M75 58v82M85 58v82" stroke="#b2b3ce" strokeWidth="5" strokeLinecap="round" strokeDasharray=".2 12" />
          <path d="M139 89C169 89 156 109 181 109" fill="none" stroke="#7465cb" strokeWidth="2" />
          <g transform="translate(94 60) rotate(0 25.5 27)">
            <g filter={'url(#' + prefix + 'drop)'}>
              <rect width="51" height="54" rx="4" fill={'url(#' + prefix + 'paper)'} stroke="#fff" strokeWidth=".9" />
              <svg
                x="3"
                y="3"
                width="45"
                height="48"
                viewBox="0 0 100 100"
                preserveAspectRatio="xMidYMid slice"
                overflow="hidden"
              >
                <use href={'#' + prefix + 's2'} clipPath={'url(#' + prefix + 'clip)'} />
              </svg>
            </g>
          </g>
          <circle cx="145" cy="89" r="2.2" fill="white" stroke="#8c7ece" strokeWidth="1.6" />
          <g className="lift">
            <g transform="translate(175 76) rotate(0 31 31.5)">
              <g filter={'url(#' + prefix + 'drop)'}>
                <rect width="62" height="63" rx="4" fill={'url(#' + prefix + 'paper)'} stroke="#fff" strokeWidth=".9" />
                <svg
                  x="3"
                  y="3"
                  width="56"
                  height="57"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="xMidYMid slice"
                  overflow="hidden"
                >
                  <use href={'#' + prefix + 's8'} clipPath={'url(#' + prefix + 'clip)'} />
                </svg>
              </g>
            </g>
            <rect x="172" y="73" width="68" height="69" rx="4" fill="none" stroke="#8574de" strokeWidth="1.3" />
            <rect
              x="169.3"
              y="70.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <rect
              x="237.3"
              y="70.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <rect
              x="169.3"
              y="139.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <rect
              x="237.3"
              y="139.3"
              width="5.4"
              height="5.4"
              rx="1.5"
              fill="white"
              stroke="#7867d8"
              strokeWidth="1.35"
            />
            <circle cx="175" cy="108" r="2.5" fill="white" stroke="#8c7ece" strokeWidth="1.6" />
          </g>
          <g className="tip" filter={'url(#' + prefix + 'drop)'}>
            <use href={'#' + prefix + 'cursor'} x="224" y="117" width="29" height="34" />
          </g>
        </svg>
      </span>
    )
  return (
    <span className="archive-zip" aria-hidden="true">
      <svg viewBox="0 0 110 100">
        <g filter={'url(#' + prefix + 'drop)'}>
          <path
            d="M20 15q0-7 7-7h41l19 19v56q0 7-7 7H27q-7 0-7-7Z"
            fill={'url(#' + prefix + 'paper)'}
            stroke="#dbd8ec"
          />
          <path d="M68 8v12q0 7 7 7h12" fill="#dcdaef" />
          <path d="M51 9v35m5-35v35" stroke="#938bce" strokeWidth="4" strokeDasharray="4 4" />
          <rect x="48" y="36" width="11" height="14" rx="3.5" fill="#756ac0" />
          <path d="M51 46h5" stroke="white" strokeWidth="2" />
        </g>
        <rect x="30" y="58" width="48" height="22" rx="6" fill="#6451d0" />
        <text
          x="54"
          y="73.2"
          textAnchor="middle"
          fontFamily="Arial,sans-serif"
          fontSize="12"
          fontWeight="700"
          fill="#fff"
          letterSpacing="2"
        >
          ZIP
        </text>
      </svg>
    </span>
  )
}
