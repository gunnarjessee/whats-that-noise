import Image from "next/image";


export default function Home() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex min-h-screen w-full max-w-3xl flex-col items-center justify-between py-32 px-16 bg-white dark:bg-black sm:items-start">

        {/* Title and description here */}

        <div className="w-full flex flex-row items-center justify-between">
          <div className="w-full">
            <h1 className="text-5xl font-bold text-zinc-900 dark:text-zinc-100">
              What's That Noise?
            </h1>
          </div>
          <div className="w-px h-48 bg-gray-300 mx-4"></div> 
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
          <button className="mt-8 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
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
    </div>
  );
}
