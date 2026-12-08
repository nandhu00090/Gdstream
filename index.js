/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import {readStartupSoundEnabled} from './src/startupSound';
import { name as appName } from './app.json';

// Start the single local preference read before mounting the animated splash.
void readStartupSoundEnabled();
AppRegistry.registerComponent(appName, () => App);
