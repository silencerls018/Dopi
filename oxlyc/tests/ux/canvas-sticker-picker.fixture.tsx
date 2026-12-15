import './canvas-node-interactions.fixture'
import { setAppLocale } from '../../src/i18n'

// The shared canvas fixture always boots in Chinese.
setAppLocale(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh-CN')
