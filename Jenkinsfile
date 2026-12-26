pipeline {
  agent any
  stages {
    stage('Install') {
      steps { sh 'npm ci || npm install' }
    }
    stage('Typecheck') {
      steps { sh 'npx tsc --noEmit' }
    }
    stage('Unit') {
      steps { sh 'npx tsx services/warehouse/allocate.test.ts' }
    }
    stage('Images') {
      steps { sh 'docker compose build' }
    }
  }
}
