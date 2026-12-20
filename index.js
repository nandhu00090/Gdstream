/**
 * @format
 */

import React from 'react';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import { AppRegistry } from 'react-native';
import App from './App';
import {readStartupSoundEnabled} from './src/startupSound';
import { name as appName } from './app.json';

// Start the single local preference read before mounting the animated splash.
void readStartupSoundEnabled();
function Root(props) {
  return <GestureHandlerRootView style={{flex: 1}}><App {...props} /></GestureHandlerRootView>;
}

AppRegistry.registerComponent(appName, () => Root);
