
'use client';
export default function Home() {
  return (
    <div className="w-full min-h-screen flex flex-col bg-white dark:bg-black text-zinc-900 dark:text-zinc-100">
      <main className="flex min-h-screen w-full max-w-3xl flex-col items-center justify-between py-32 px-16 bg-white dark:bg-black sm:items-start">

        {/* Title and description here */}

        <div className="w-full flex sm:flex-row sm:items-center justify-between flex-col items-start">
          <div className="w-full">
            <h1 className="text-5xl font-bold text-zinc-900 dark:text-zinc-100">
              What's That Noise?
            </h1>
          </div>
          <div className="sm:w-px sm:h-48 bg-gray-300 sm:mx-4 w-94 h-px my-4 w-full sm:w-none"></div> 
          <div className="w-full">
            <p className="mt-4 ml-8 text-2xl text-zinc-700 dark:text-zinc-300">
              Created to help diagnose unwanted noises in vehicles.
            </p>
          </div>
        </div>


        {/* upload and diagnose content here */}
        <div className="w-full flex flex-col items-center mt-16">
          <div className="w-full border-2 border-dashed border-zinc-300 rounded-lg p-8 flex flex-col items-center justify-center">
            <p className="text-zinc-500 dark:text-zinc-400">
              [Upload Component Placeholder]
            </p>
          </div>
          <button 
            className="mt-8 px-6 py-3 text-white rounded-lg bg-gradient-to-r from-blue-400 to-blue-700 hover:from-green-500 hover:to-blue-700 transition-colors duration-600 ease-in-out"
            onClick={(e) => {
              // functionality to diagnose noise goes here
            }}
          >
            Diagnose Noise
          </button>
        </div>

        {/* disclaimer about data usage and information about the app */}
        <div className="w-full mt-16">
          <p className="text-zinc-500 dark:text-zinc-400 text-sm">
            Disclaimer: This application is for informational purposes only. Uploaded audio files will be used to improve our diagnostic algorithms. Please do not upload sensitive or personal information. 
          </p>
          <p>Note that this is for engine noise only.</p>
        </div>
      </main>
      <footer>
        <div className="w-full py-4 px-8 bg-zinc-200 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 text-center text-sm">
          &copy; 2025 LBS. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
